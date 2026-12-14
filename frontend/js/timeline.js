/* 摸工坊 · 时间轴 */
(function () {
  'use strict';
  const MW = window.MW;
  const { clamp, esc, fmtTime } = MW;

  let zoom = clamp(Number(localStorage.getItem('mw.tlZoom')) || 64, .001, 220);
  let rulerEl, lanesEl, gutterEl, contentEl, playheadEl, scrollEl;
  let dragging = null;
  let selectedClip = null;

  const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;

  /* ---------------- 轨道状态：小眼睛（停用）/ 锁 ----------------
   * 状态写进剧本注释行，跟回声扩展注释走同一套：# mw-track:2 mute=1 lock=0
   * 这样所有模式看到的是同一份真实剧本，切换/导出/导入都同步。
   * mute = 停用预览演出，保留位置；lock = 禁止时间轴修改。 */
  const TRACK_LIMIT = 64;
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

  // 音频分类沿用播放器。内核会按并行事件切开同一句，录音只铺一次。
  const audioCache=new WeakMap();
  function soundInfo(seg){
    const raw=seg.raw||MW.getLine(seg.line),cached=audioCache.get(seg);
    if(cached?.raw===raw)return cached;
    const tracks=MW.Sound.tracks(seg),recorded=tracks.find(t=>t.voice);
    const pending=!recorded&&seg.dialogue&&/\{\*[^{}]*\}/.test(raw);
    const result={raw,tracks,recorded,pending};audioCache.set(seg,result);return result;
  }
  function replayLabel(scene){
    const dice=scene.dice?.items.map(roll=>`${roll.label} D${roll.faces} → ${roll.roll} ${roll.level}`)||[];
    const hp=Object.entries(scene.hp||{}).map(([name,v])=>`${name} 血量 ${v.begin} → ${v.finish}`);
    return [...dice,...hp].join(' · ');
  }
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
      { id: 'chapter', name: '章节', icon: 'book', h: 26 },
      { id: 'main', name: '主线', icon: 'bubble', h: 36 },
    ];
    const marked = Math.max(0, ...Object.keys(TrackState.read()).map(Number).filter((n) => n <= TRACK_LIMIT));
    for (let t = 1; t <= Math.min(TRACK_LIMIT, Math.max(maxTrack, marked, 1)); t++) list.push({ id: 'trk:' + t, name: '轨道 ' + t, icon: 'layers', h: 30, track: t });
    if(tl?.segments.some(s=>s.scene.dice||Object.keys(s.scene.hp||{}).length))list.push({id:'replay',name:'检定与血量',icon:'sparkle',h:32});
    list.push({ id: 'event', name: '演出事件', icon: 'sparkle', h: 28 });
    list.push({ id: 'video', name: '视频', icon: 'film', h: 28 });
    if(tl?.segments.some(s=>soundInfo(s).recorded||soundInfo(s).pending))list.push({id:'voice',name:'对白配音',icon:'music',h:32});
    for(const [id,name,icon] of [['location','常驻气泡','bubble'],['cast','出场角色','user'],['bg','背景','image'],['audio','声音','music']]){
      if(tl?.segments.some(seg=>{const s=seg.scene;return id==='cast'?s.sprites.some(p=>p.alpha>0):id==='location'?s.bubbles.some(b=>b.persistent):id==='audio'?s.music||soundInfo(seg).tracks.some(t=>!t.voice):s.background;}))list.push({id,name,icon,h:28});
    }
    // 不改变轨道编号。空投放轨仍可用，但首屏优先展示已有内容。
    const used=new Set((tl?.stmts||[]).filter(s=>s.frames>0).map(s=>s.track));
    const cues=tl?.cues||[];
    const empty=l=>l.track?!used.has(l.track):l.id==='event'?!cues.some(c=>c.kind!=='video'):l.id==='video'?!cues.some(c=>c.kind==='video'):false;
    return list.sort((a,b)=>Number(empty(a))-Number(empty(b)));
  }

  /** 一行剧本的短标签（时间轴片段上用） */
  function lineLabel(line, max = 18) {
    const p = MW.parseLine(MW.getLine(line));
    if (p.type === 'dialog') { const s = MW.plain(p.text || '') || '（空白台词）'; return s.length > max ? s.slice(0, max) + '…' : s; }
    if (p.type === 'place') return (p.what === 'background' ? '背景 · ' : '') + String(p.target || '').slice(0, max);
    if (p.cmd==='compose') return '模板 · '+p.body.split('|',1)[0];
    const raw = MW.CommandZh.show(MW.getLine(line).trim());
    if (p.cmd==='video') { const c=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===line); if(c)return cueLabel(c); }
    return raw.length > max ? raw.slice(0, max) + '…' : raw || '空行';
  }
  /** 演出事件的短标签：粒子 · rain_m / 镜头 · push / … */
  function cueLabel(c) {
    const P = c.params || {};
    if(c.kind==='compose') return '模板 · '+P.name;
    if(c.kind==='video') return (({insert:'画中画',bg:'背景',play:'整屏'})[P.mode]||'视频')+' · '+String(P.src||'').split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,'');
    const names = { particle: '粒子', camera: '镜头', act: '立绘', fx: '特效', curtain: '幕布', video: '视频', title: '文字' };
    const base = P.preset || P.mode || (c.kind === 'video' ? String(P.src || '').split(/[\\/]/).pop() : '') || String(c.id || '').split('.').pop();
    return (names[c.kind] || MW.CommandZh.tag(c.kind)) + ' · ' + MW.CommandZh.effect(c.kind,base,c.id);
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
    MW.on('selection', () => { if(MW.S.mode==='pro'){markSelected(); scrollToTime(true);} });
    MW.on('tick', tick);
    MW.on('doc', render);
    MW.on('mode',()=>{followOnOpen=true;render();});
    MW.on('command-language', render);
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
    return candidates.find((s) => s * zoom >= 54) || Math.ceil(54 / zoom / 3600) * 3600;
  }

  // 一小时长稿按秒排满会有几千个节点。只生成视窗和前后各一屏的尺标。
  function rulerWindow(scroller,holder,seconds,step,unit,makeTick){
    const count=Math.floor(seconds/step)+2;
    let first=-1,last=-1;
    return function drawTicks(){
      const left=scroller.scrollLeft, width=Math.max(scroller.clientWidth,640), stride=step*unit;
      const a=Math.max(0,Math.floor(left/stride)),b=Math.min(count,Math.ceil((left+width)/stride)+1);
      if(a>=first&&b<=last)return;
      const pad=Math.ceil(width/stride);
      first=Math.max(0,a-pad);last=Math.min(count,b+pad);
      let html='';for(let i=first;i<last;i++)html+=makeTick(i*step,i);
      holder.innerHTML=html;
    };
  }
  let refreshTicks, followOnOpen=false;
  // 导航条始终代表整集。框选只改视野，不移动播放头、不改剧本或撤销记录。
  let mapTimeline, mapRange, previousView;
  function showViewport() {
    const viewport=MW.$('#tlViewport');
    if (!viewport || !scrollEl) return;
    const duration=Math.max(1,totalFrames()), width=Math.max(1,frameToX(duration));
    const lo=mapRange ? Math.min(mapRange.from,mapRange.to) : scrollEl.scrollLeft/width;
    const hi=mapRange ? Math.max(mapRange.from,mapRange.to) : (scrollEl.scrollLeft+scrollEl.clientWidth)/width;
    viewport.style.left=clamp(lo,0,1)*100+'%';
    viewport.style.width=Math.max(0,Math.min(1,hi)-Math.max(0,lo))*100+'%';
    viewport.classList.toggle('choosing',!!mapRange);
  }
  function updateMap(tl) {
    if (mapTimeline!==tl) {
      mapTimeline=tl; mapRange=previousView=null;
      MW.$('#tlBack').disabled=true;
      const pick=MW.$('#tlChapters');
      pick.replaceChildren(new Option('全片导航',''));
      (tl?.chapters||[]).forEach((c,i)=>pick.add(new Option(`${i+1} · ${c.title || '未命名'}　#${c.line}　${fmtTime(c.start,tl.fps)}`,String(i))));
      pick.disabled=!tl?.chapters?.length;
    }
    showViewport();
  }
  function bindMap() {
    const input=MW.$('#tlOverview'), pick=MW.$('#tlChapters'), back=MW.$('#tlBack');
    const fraction=e=>{const r=input.getBoundingClientRect();return clamp((e.clientX-r.left)/Math.max(1,r.width),0,1);};
    pick.onchange=()=>{
      if(pick.value==='')return;
      const chapter=MW.S.tl?.chapters?.[Number(pick.value)];pick.value='';
      if(chapter){locate(chapter.start);MW.selectLine(chapter.line,{seek:false});}
    };
    input.oninput=e=>{if(!mapRange)locate(+e.target.value);};
    input.ondblclick=fit;
    input.addEventListener('pointerdown',e=>{
      if(!e.shiftKey || e.button!==0 || !totalFrames() || mapRange)return;
      e.preventDefault();input.setPointerCapture(e.pointerId);
      const from=fraction(e);mapRange={from,to:from,id:e.pointerId};showViewport();
    });
    input.addEventListener('pointermove',e=>{
      if(mapRange?.id!==e.pointerId)return;
      mapRange.to=fraction(e);showViewport();
    });
    input.addEventListener('pointerup',e=>{
      if(mapRange?.id!==e.pointerId)return;
      const from=mapRange.from,to=fraction(e);mapRange=null;
      if(Math.abs(to-from)*input.clientWidth<4){showViewport();return;}
      previousView={zoom,left:scrollEl.scrollLeft};back.disabled=false;
      const duration=totalFrames()/MW.S.tl.fps;
      setZoom(scrollEl.clientWidth/(duration*Math.abs(to-from)));
      scrollEl.scrollLeft=duration*zoom*Math.min(from,to);refreshTicks?.();showViewport();
    });
    function cancel(){mapRange=null;showViewport();}
    input.addEventListener('pointercancel',cancel);
    input.addEventListener('lostpointercapture',cancel);
    window.addEventListener('keydown',e=>{if(mapRange&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();cancel();}},true);
    back.onclick=()=>{
      if(!previousView)return;
      const saved=previousView;previousView=null;back.disabled=true;
      setZoom(saved.zoom);scrollEl.scrollLeft=saved.left;refreshTicks?.();showViewport();
    };
  }
  function layoutChanged(){
    if(!scrollEl||MW.S.mode!=='pro')return;
    contentEl.style.width=contentWidth()+'px';
    if(followOnOpen && scrollEl.clientWidth){followOnOpen=false;scrollToTime(true);}
    refreshTicks?.();showViewport();
  }
  function render() {
    if (!rulerEl || MW.S.mode!=='pro') return;
    const tl = MW.S.tl;
    const w = contentWidth();
    contentEl.style.width = w + 'px';
    updateMap(tl);
    const layerDefs = lanes();
    const ts = TrackState.read();
    // gutter：并行轨道（trk:N）带小眼睛（停用）和锁；主线/章节等固定轨不带
    gutterEl.innerHTML = '<div class="ruler-spacer"></div>' + layerDefs.map((l) => {
      const isTrk = l.id.startsWith('trk:');
      const n = isTrk ? Number(l.id.slice(4)) : 0;
      const st = ts[n] || { mute: false, lock: false };
      const ctl = isTrk ? `<span class="trk-ctl">
        <button class="trk-eye ${st.mute ? 'off' : ''}" data-trk="${n}" data-act="mute" title="${st.mute ? '轨道已停用：点此恢复' : '停用这条轨道的演出和视频'}" aria-label="轨道 ${n} 停用开关" aria-pressed="${st.mute}">${icon(st.mute ? 'eye-off' : 'eye')}</button>
        <button class="trk-lock ${st.lock ? 'on' : ''}" data-trk="${n}" data-act="lock" title="${st.lock ? '轨道已锁定：点此解锁' : '锁定这条轨道（不能选中、拖动、修改）'}" aria-label="轨道 ${n} 锁定开关" aria-pressed="${st.lock}">${icon(st.lock ? 'lock' : 'unlock')}</button>
      </span>` : '';
      return `<div class="lane-label ${st.mute ? 'trk-muted' : ''} ${st.lock ? 'trk-locked' : ''}" style="height:${l.h}px;flex-basis:${l.h}px">${icon(l.icon)}<span>${esc(l.name)}</span>${ctl}</div>`;
    }).join('');

    if (!tl || !tl.segments.length) {
      refreshTicks=null;rulerEl.innerHTML = '';lanesEl._content=null;tick();
      lanesEl.innerHTML = '<div class="tl-empty">写第一句台词后，这里会长出可拖的时间轴</div>';
      playheadEl.style.left = '0px';
      return;
    }
    const step=chooseStep();
    let ticks='<div class="tl-ticks"></div>';
    const chapters = (tl.chapters && tl.chapters.length) ? tl.chapters : [{ title: (MW.S.source && MW.S.source.episode) || '全片', start: 0, end: tl.totalFrames, line: 0 }];
    chapters.forEach((c) => {
      const x = frameToX(c.start), ww = frameToX(c.end - c.start);
      if(ww<22)return; // 过短的章节可从全片导航选择，不让文字挤压相邻章节。
      ticks += `<div class="chapter-span" style="left:${x}px;width:${ww}px">${esc(c.title)}</div>`;
    });
    rulerEl.innerHTML = ticks;
    refreshTicks=rulerWindow(scrollEl,rulerEl.firstElementChild,tl.totalFrames/tl.fps,step,zoom,(s,i)=>{
      const major=i%2===0;
      return `<div class="tick ${major?'major':''}" style="left:${s*zoom}px">${major?`<span>${fmtTick(s)}</span>`:''}</div>`;
    });

    // lanes
    const segs = tl.segments;
    const html = layerDefs.map((lane) => {
      const clips = clipsFor(lane.id, segs);
      const fill = clips || '<div class="lane-empty">本集没有该类片段</div>';
      return `<div class="tl-lane" style="height:${lane.h}px" data-lane="${esc(lane.id)}">${fill}</div>`;
    }).join('');
    if(lanesEl._content!==html||lanesEl.querySelector('.tl-empty')){
      lanesEl.innerHTML=html;lanesEl._content=html;
    }
    if(followOnOpen&&scrollEl.clientWidth){followOnOpen=false;scrollToTime(true);}
    refreshTicks();markSelected();
    tick();
    // 轨道名在 .tl-gutter、轨道条在 .tl-scroll，两个兄弟节点：纵向滚动必须同步，否则名与条错行
    if (!scrollEl._syncBound) {
      scrollEl._syncBound = true;
      scrollEl.addEventListener('scroll', () => { if (gutterEl) gutterEl.scrollTop = scrollEl.scrollTop; refreshTicks?.();showViewport(); }, { passive: true });
    }
  }

  function fmtTick(s) {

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
        return `<div class="clip ${cls}" data-track="0" data-line="${s.line}" style="left:${frameToX(s.start)}px;width:${Math.max(6, frameToX(Math.max(1, s.frames)))}px;${sp && sp.color ? `--speaker-color:${sp.color};` : ''}" title="${esc(lineLabel(s.line, 40))} · ${esc(fmtTime(s.start, fps))}">
          <span class="cl-label">${esc(lineLabel(s.line))}</span><span class="trim" data-trim="1"></span></div>`;
      }).join('');
    }
    if (lane.startsWith('trk:')) {
      const t = Number(lane.slice(4));
      const st = TrackState.get(t);
      const cls = `clip fx movable${st.mute ? ' trk-muted' : ''}${st.lock ? ' trk-locked' : ''}`;
      return (tl.stmts || []).filter((s) => s.track === t && s.frames>0).map((s) => `<div class="${cls}" data-line="${s.line}" data-track="${s.track}" style="left:${frameToX(s.start)}px;width:${Math.max(8, frameToX(Math.max(1, s.frames || 2)))}px" title="${esc(lineLabel(s.line, 40))} · 轨道 ${s.track}${st.mute ? ' · 已停用' : ''}${st.lock ? ' · 已锁定' : ''}${s.frames ? ' · ' + esc(fmtTime(s.start, fps)) : ''}">
        <span class="cl-label">${esc(lineLabel(s.line))}</span>${st.lock ? '' : '<span class="trim" data-trim="1"></span>'}</div>`).join('');
    }
    if (lane === 'event') {
      return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => c.kind !== 'video').map(({ c, i }) => {
        const frames = c.frames || (c.end > c.start ? c.end - c.start : 12);
        return `<div class="clip fx${c.muted ? ' trk-muted' : ''}" data-line="${c.line}" data-track="${c.track || 0}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(6, frameToX(frames))}px" title="${esc(cueLabel(c))} · ${esc(fmtTime(c.start, fps))}">
          <span class="cl-label">${esc(cueLabel(c))}</span></div>`;
      }).join('');
    }
    if (lane === 'video') {
      return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => c.kind === 'video').map(({ c, i }) => {
        const frames = c.frames || (c.end > c.start ? c.end - c.start : 30);
        return `<div class="clip music${c.muted ? ' trk-muted' : ''}" data-line="${c.line}" data-track="${c.track || 0}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(frames))}px" title="${esc(cueLabel(c))}">
          <span class="cl-label">${esc(cueLabel(c))}</span>${TrackState.isLocked(c.track) ? '' : '<span class="trim" data-trim="1"></span>'}</div>`;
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
    if(lane==='location'||lane==='cast'||lane==='replay'){
      const runs=[];
      for(const seg of segs){if(!seg.frames)continue;
        const label=lane==='replay'?replayLabel(seg.scene):lane==='location'?seg.scene.bubbles.filter(b=>b.persistent).map(b=>b.text||b.media).join(' · '):seg.scene.sprites.filter(s=>s.alpha>0).map(s=>s.name).join('、');
        if(!label)continue;const last=runs.at(-1);
        const eventStart=lane==='replay'?Math.max(seg.scene.dice?.start??-1,...Object.values(seg.scene.hp||{}).map(h=>h.start)):null;
        if(last?.label===label&&last.end===seg.start&&last.eventStart===eventStart){last.end=seg.end;last.frames+=seg.frames;}
        else runs.push({...seg,label,eventStart});
      }
      return runs.map(r=>clipHTML(r,{cls:lane==='cast'?'fx':'title',trim:false})).join('');
    }
    if(lane==='voice'){
      const seen=new Set(), clips=[];
      for(const s of segs){
        const {recorded,pending}=soundInfo(s);
        if((!recorded&&!pending)||seen.has(s.line))continue;
        seen.add(s.line);
        const who=s.dialogue?.speakers?.[0]?.name||'配音',seconds=recorded?.seconds;
        const frames=seconds?Math.round(seconds*fps):MW.stmtOfLine(s.line)?.frames||s.frames;
        const label=who+' · '+(pending?'待配音':seconds?seconds+' 秒':'原声');
        clips.push(clipHTML({...s,start:s.stmtStart??s.start,frames},{cls:pending?'fx':'music',trim:false,label}));
      }
      return clips.join('');
    }
    if (lane === 'audio') {
      let out = '';
      let musicStart = null, musicName = null;
      segs.forEach((s, i) => {
        if (s.scene.music !== musicName) {
          if (musicName && musicStart != null) out += `<div class="clip music" data-line="${byIndex(musicStart).line}" style="left:${frameToX(byIndex(musicStart).start)}px;width:${Math.max(8, frameToX(s.start - byIndex(musicStart).start))}px"><span class="cl-label">♪ ${esc(musicName)}</span></div>`;
          musicName = s.scene.music; musicStart = s.scene.music ? i : null;
        }
        if(s.stmtStart!=null&&s.stmtStart!==s.start)return;
        soundInfo(s).tracks.filter(t=>!t.voice||MW.S.ui.timelineMode!=='pro').forEach(({name:n,delay,seconds}, k) => {
          out += `<div class="clip sfx" data-line="${s.line}" style="left:${frameToX(s.start+delay) + k * 3}px;width:${Math.max(6, zoom * (seconds||.28))}px" title="音效 ${esc(n)}"><span class="cl-label">${esc(n)}</span></div>`;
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
    const overview=MW.$('#tlOverview');overview.max=Math.max(1,totalFrames()-1);overview.value=MW.S.time;
    if (MW.S.playing&&MW.S.mode==='pro') scrollToTime(false);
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
  function locate(frame){
    MW.pause();MW.seekFrame(clamp(Math.round(frame),0,Math.max(0,totalFrames()-1)));
    scrollEl.scrollLeft=Math.max(0,frameToX(MW.S.time)-scrollEl.clientWidth*.38);refreshTicks?.();
  }
  function jump(q,reverse=false){
    const tl=MW.S.tl;if(!tl||!q)return;
    if(/^#\d+$/.test(q)){
      const n=+q.slice(1),st=MW.stmtOfLine(n);if(!st)return MW.toast('行号超出剧本','warn');
      locate(st.start);MW.selectLine(n,{seek:false});return;
    }
    if(/^\d+f$/i.test(q))return locate(+q.slice(0,-1));
    if(/^\d+(?::\d{1,2}){0,3}(?:\.\d+)?$/.test(q)){
      const a=q.split(':').map(Number),frames=a.length===4?a.pop():0;
      if(frames>=tl.fps||a.slice(1).some(v=>v>=60))return MW.toast('请检查分、秒和帧号','warn');
      return locate(a.reduce((n,x)=>60*n+x,0)*tl.fps+frames);
    }
    const term=q.toLowerCase(),matches=[],seen=new Set();
    for(const s of tl.segments){
      if(!s.frames||seen.has(s.line))continue;
      seen.add(s.line);
      const names=s.dialogue?.speakers?.map(p=>p.name).join(' ');
      const place=s.scene.bubbles.filter(b=>b.persistent).map(b=>b.text).join(' ');
      const label=[s.label,s.dialogue?.text,names,place,replayLabel(s.scene),soundInfo(s).pending?'待配音':''].join(' ');
      if(label.toLowerCase().includes(term))matches.push(s);
    }
    const hit=reverse?(matches.findLast(s=>s.start<MW.S.time)||matches.at(-1)):(matches.find(s=>s.start>MW.S.time)||matches[0]);
    if(!hit)return MW.toast('没有找到这段文字','warn');
    locate(hit.start);MW.selectLine(hit.line,{seek:false});
    MW.toast(`第 ${matches.indexOf(hit)+1} / ${matches.length} 处 · 行 ${hit.line}`,'ok',1200);
  }
  function bind() {
    MW.$('#tlJump').onkeydown=e=>{e.stopPropagation();if(!e.isComposing&&e.key==='Enter')jump(e.target.value.trim(),e.shiftKey);};
    MW.$('#tlFocus').onclick=()=>{const st=MW.stmtOfLine(MW.S.selection.line);if(!st?.frames)return MW.toast('请先选一段有时长的内容','warn');setZoom(scrollEl.clientWidth*.76*MW.S.tl.fps/st.frames);locate(st.start);scrollEl.scrollLeft=Math.max(0,frameToX(st.start)-scrollEl.clientWidth*.1);};
    bindMap();
    let pan=null;
    scrollEl.addEventListener('pointerdown',e=>{if(e.button!==1)return;e.preventDefault();e.stopPropagation();scrollEl.setPointerCapture(e.pointerId);pan={x:e.clientX,y:e.clientY,l:scrollEl.scrollLeft,t:scrollEl.scrollTop};},true);
    scrollEl.addEventListener('pointermove',e=>{if(pan){scrollEl.scrollLeft=pan.l+pan.x-e.clientX;scrollEl.scrollTop=pan.t+pan.y-e.clientY;}});
    scrollEl.addEventListener('lostpointercapture',()=>{pan=null;});
    rulerEl.addEventListener('pointercancel',()=>{dragging=null;});
    gutterEl.addEventListener('wheel',e=>{if(scrollEl.scrollHeight>scrollEl.clientHeight){e.preventDefault();scrollEl.scrollTop+=e.deltaY}},{passive:false});
    // 标尺：点击/拖动定位
    rulerEl.addEventListener('pointerdown', (e) => {
      if (e.button!==0) return;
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
      const video=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===line);
      if (video) {
        MW.S.ui.inspTab='content';
        MW.seekFrame(clamp(xToFrame(e.clientX-contentEl.getBoundingClientRect().left),video.start,video.start+video.frames-1),{select:false});
      }
      MW.selectLine(line, {seek: !video});
      if (locked) {
        MW.toast(`轨道 ${clipTrack} 已锁定，先点轨道头的锁解开`, 'warn', 1600);
        return;
      }
      if(['replay','location','cast','bg','audio','voice','chapter'].includes(clip.closest('.tl-lane')?.dataset.lane)){
        MW.seekFrame(xToFrame(e.clientX-contentEl.getBoundingClientRect().left));return;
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
      if (cue && !video) MW.seekFrame(cue.start,{select:false});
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
      if (dragging.kind !== 'clip' || MW.S.ui.timelineMode !== 'pro' || (dragging.cue && dragging.cue.kind !== 'video')) return;
      // 上下拖：换轨道（拖到空轨上就是新建一条轨道）
      if (dragging.track != null && Math.abs(dy) > Math.abs(dx) + 4) {
        dragging.vertical = true;
        const over = document.elementsFromPoint(e.clientX, e.clientY).find(el=>el.classList.contains('tl-lane'));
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
      const start = (MW.stmtOfLine(dragging.line) || {}).start || 0;
      const target = start + xToFrame(dx);
      const delta = (e.altKey ? target : snapFrames(target)) - start;
      showTip(dragging.clip, (delta >= 0 ? '+' : '') + delta + 'f');
      dragging.frameNew = delta;
    });
    lanesEl.addEventListener('pointercancel', () => {
      if (!dragging) return;
      dragging = null; hideTip(); hideSnapLine(); lanesEl._content=null;render();
    });
    lanesEl.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      const d = dragging; dragging = null;
      hideTip();
      hideSnapLine();
      if (!d.moved) return;
      lanesEl._content=null;d.clip.style.transform='';
      if (d.kind === 'trim') {
        const frames = d.frames || Math.round(xToFrame(d.clip.style.width));
        trimLine(d.line,frames);
        MW.toast(`片段时长改为 ${(frames / (MW.S.tl.fps || 30)).toFixed(2)} 秒`);
        return;
      }
      if (d.vertical && d.trackNew!=null && TrackState.isLocked(d.trackNew)) {render();return MW.toast('目标轨道已锁定','warn');}
      if (d.vertical && d.trackNew != null && d.trackNew !== d.track && !TrackState.isLocked(d.trackNew)) { setLineTrack(d.line, d.trackNew); return; }
      if (!d.vertical && d.frameNew) { moveLineStart(d.line, d.frameNew); return; }
      render();
    });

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
    updateZoomLabel();
    MW.$('#tlZoom').addEventListener('keydown',e=>{
      if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();setZoom(zoom*(['ArrowRight','ArrowUp'].includes(e.key)?1.25:.8));
    });
    MW.$('#tlZoom').addEventListener('input', (e) => setZoom(Number(e.target.value)));
    MW.$('#tlZoomIn').onclick = () => setZoom(zoom * 1.25);
    MW.$('#tlZoomOut').onclick = () => setZoom(zoom / 1.25);
    MW.$('#tlFit').onclick = fit;
    const vidBtn = MW.$('#tlAddVideo');
    if (vidBtn) vidBtn.onclick = ()=>openAddVideo();
    const trackBtn = MW.$('#tlAddTrack');
    if (trackBtn) trackBtn.onclick = async () => {
      if (!MW.S.doc) return;
      const n = Math.max(0, ...lanes().map((l) => l.track || 0), ...Object.keys(TrackState.read()).map(Number).filter((t) => t <= TRACK_LIMIT));
      if (n >= TRACK_LIMIT) return MW.toast('最多 64 条并行轨道', 'warn');
      MW.S.ui.timelineMode = 'pro';
      await TrackState.set(n + 1, 'lock', false);
      render();
      const target = lanesEl.querySelector(`[data-lane="trk:${n + 1}"]`);
      if (target) scrollEl.scrollTop = Math.max(0, target.offsetTop - scrollEl.clientHeight / 2);
      MW.toast(`已加轨道 ${n + 1}`);
    };
    scrollEl.addEventListener('wheel', (e) => {
      // Ctrl / ⌘ + 滚轮 = 缩放；普通滚轮 = 横移（Shift 加速 3×）
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom * (e.deltaY > 0 ? .9 : 1/.9), e.clientX-scrollEl.getBoundingClientRect().left); return; }
      if ((e.shiftKey || scrollEl.scrollHeight <= scrollEl.clientHeight) && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        scrollEl.scrollLeft += e.deltaY * (e.shiftKey ? 3 : 1);
      }
    }, { passive: false });

    window.addEventListener('resize', layoutChanged);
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
  function updateZoomLabel(){
    const el=MW.$('#tlZoomVal');
    el.textContent=zoom<.1?zoom.toFixed(3):zoom<1?zoom.toFixed(2):zoom<10?zoom.toFixed(1):String(Math.round(zoom));
    el.title=`每秒 ${el.textContent} 像素`;
  }
  function setZoom(z,anchor) {
    const frame=anchor==null?null:(scrollEl.scrollLeft+anchor)/pxPerFrame();
    zoom = clamp(Number(z) || 1, .001, 220);
    localStorage.setItem('mw.tlZoom', zoom);
    MW.$('#tlZoom').value = zoom;
    updateZoomLabel();
    render();
    if(frame==null)scrollToTime(true);else scrollEl.scrollLeft=frameToX(frame)-anchor;refreshTicks?.();showViewport();
  }
  function fit() {
    if (!scrollEl || !MW.S.tl || !MW.S.tl.totalFrames) return;
    const sec = MW.S.tl.totalFrames / MW.S.tl.fps;
    setZoom(Math.max(1,scrollEl.clientWidth - 90) / Math.max(1, sec));scrollEl.scrollLeft=0;showViewport();
  }

  /* ---------------- 轨道 / 开始时间：都写回剧本 ---------------- */
  /** 把一行演出指令换到某条轨道（0 = 主线）。空轨拖上去就等于新建一条轨道。 */
  // 时间轴与文本共用一条 <at>，保留同一行的其它排程参数。
  async function timing(line,key,value,label) {
    const st=MW.stmtOfLine(line);if(!st || TrackState.isLocked(st.track))return;
    let prev=line-2, a=MW.lines();while(prev>=0 && /^\s*(?:#|$)/.test(a[prev]))prev--;
    const tag=a[prev]?.trim().match(/^<at>:(.*)$/i);
    const parts=(tag?.[1]||'').split(',').map(s=>s.trim()).filter(s=>s && !s.startsWith(key+'='));
    if(value!=null)parts.push(key+'='+value);
    const at=tag?prev:line-1;
    const video=key==='hold' && /^\s*<video>:(?!stop)/.test(a[line-1]);
    let index=line;
    await MW.mutateScript(arr=>{
      if (/^\s*<(?:fx|camera|particle|curtain|video|transition|act|title|weather)>/.test(arr[line-1]) && !(key==='hold' && arr[line-1].includes('<curtain>'))) {
        arr[line-1]=arr[line-1].replace(new RegExp(',\\s*'+key+'=[^,]*','ig'),'');
      }
      if(video) {arr[line-1]=arr[line-1].replace(/,\s*dur=[^,]*/ig,'')+',dur='+value;parts.pop();}
      if(parts.length){arr.splice(at,tag?1:0,'<at>:'+parts.join(','));if(!tag)index++;}
      else if(tag){arr.splice(at,1);index--;}
      MW.S.selection.line=index;
    },label);
    MW.selectLine(index,{seek:false});
  }
  function setLineTrack(line,track){
    if(track>TRACK_LIMIT || TrackState.isLocked(track)) return MW.toast('目标轨道无法编辑','warn');
    return timing(line,'track',track||null,'修改轨道');
  }
  function trimLine(line,frames){return timing(line,'hold',clamp(Math.round(frames),1,2160000),'裁剪片段');}

  /** 把一行往后/往前挪 delta 帧：在它前面维护一行 <at>（内核按「上一句的起点 + N」排时间） */
  async function moveLineStart(line, delta) {
    const st = MW.stmtOfLine(line);
    if (!st || TrackState.isLocked(st.track)) return;
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const stmts = (MW.S.tl && MW.S.tl.stmts) || [];
    const block = st.block == null ? null : (MW.S.tl.blocks || [])[st.block];
    let anchorStart = block ? block.start : 0;
    for (let n = line - 1; n >= 1; n--) {
      const s = stmts[n - 1];
      if (!block && s && s.block == null && s.advances && s.frames > 0) { anchorStart = s.start; break; }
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
    const text = '<at>:' + [String(offset), ...keep].join(',');
    await MW.mutateScript((a) => {
      // 显式 at= 的优先级高于上一行的 <at>；拖动时以新位置为准。
      if(!/^\s*<compose>:/.test(a[line-1]))a[line - 1] = a[line - 1].replace(/,\s*at=\d+(?:\.\d+)?(?=,|$)/i, '');
      if (atLine) a[atLine - 1] = text;
      else a.splice(line - 1, 0, text);
    }, '移动片段', { select: line + (atLine ? 0 : 1) });
    MW.seekFrame(want, { select: false });
    MW.toast(`片段移到 ${(want / fps).toFixed(2)} 秒`, 'ok', 1800);
  }

  /* ---------------- 加视频 ---------------- */
  function openAddVideo(preferred='video.bg') {
    if (!MW.S.doc) return;
    if (MW.S.ui.previewDoc) return MW.toast('请先退出示例预览', 'warn');
    if (!MW.Perf) return MW.toast('演出台还没装好', 'warn');
    const fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const modes = [['video.bg', '背景视频', '铺满背景，剧情照常继续'], ['video.play', '整屏播放', '占满画面，剧情停下来'], ['video.insert', '画中画', '角落里放一小块，剧情照常']];
    const scaleOpts = [['0.3', '小'], ['0.5', '中'], ['0.75', '大']];
    MW.Dialogs.open({
      title: '加视频', eyebrow: '时间轴',
      body: `<div class="form-grid">
        <div class="field"><label>怎么放</label><div class="seg seg-mini" id="vdMode" role="group" aria-label="视频方式">${modes.map(([id, n], i) => `<button data-vmode="${id}" class="${i === 0 ? 'active' : ''}" aria-pressed="${i === 0}">${n}</button>`).join('')}</div></div>
        <div class="field"><label for="vdFile">本地视频</label><input type="file" class="input" id="vdFile" accept=".mp4,.m4v,.webm,.mov,.mkv"></div>
        <div class="field"><label for="vdSrc">或用已有素材</label><input type="text" class="input" id="vdSrc" placeholder="选择素材或输入路径" list="vdList"><datalist id="vdList"></datalist></div>
        <div class="field"><label>时长（秒）</label><div class="row"><input type="number" class="input" id="vdSec" value="5" min="0.1" max="36000" step="0.1"><button class="btn small ghost" id="vdProbe" title="用 ffprobe 量一下视频多长">量一下</button></div></div>
        <div class="field" id="vdScaleWrap" hidden><label>画中画大小</label><div class="seg seg-mini" id="vdScale" role="group" aria-label="画中画大小">${scaleOpts.map(([v, n], i) => `<button data-vscale="${v}" class="${i === 1 ? 'active' : ''}" aria-pressed="${i === 1}">${n}</button>`).join('')}</div></div>
        <div class="field"><label>声音</label><div class="row"><input type="range" id="vdVol" min="0" max="100" step="5" value="0"><span class="val mono" id="vdVolVal">静音</span></div></div>
      </div>
      <div class="form-grid"><div class="field"><label for="vdIn">素材入点（秒）</label><input class="input" type="number" id="vdIn" value="0" min="0" step="0.1"></div>
      <div class="field"><label for="vdRate">播放速度</label><select class="select" id="vdRate">${[.25,.5,.75,1,1.25,1.5,2,3,4].map(n=>`<option value="${n}" ${n===1?'selected':''}>${n}×</option>`).join('')}</select></div></div>
      <div class="form-note" id="vdNote">背景视频不占剧情时间；整屏视频会占时间（剧情停下等它播完）；画中画也不占。</div>
      <div class="toggle-row" style="margin-top:6px"><div><div class="t">循环播放</div><div class="d">播完从头再来（背景视频常用）</div></div><div class="toggle on" id="vdLoop" role="switch" aria-checked="true"></div></div>`,
      footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="vdOk">插入视频</button></div>',
      mount(box) {
        let mode = 'video.bg', loop = true, scale = '0.5';
        const $ = (s) => box.querySelector(s);
        const sec = $('#vdSec'), vol = $('#vdVol'), volVal = $('#vdVolVal');
        const source = $('#vdSrc'), fileInput = $('#vdFile'), ok = $('#vdOk');
        let loading = false;
        source.addEventListener('input', () => { fileInput.value = ''; });
        fileInput.onchange = () => {
          const file = fileInput.files[0];
          if (!file) return;
          source.value = '';
          const video = document.createElement('video');
          const url = URL.createObjectURL(file);
          const done = () => { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); };
          video.preload = 'metadata';
          video.onloadedmetadata = () => { if (fileInput.files[0] === file && Number.isFinite(video.duration)) sec.value = String(Math.max(.1, Math.round(video.duration * 10) / 10)); done(); };
          video.onerror = () => { if (fileInput.files[0] === file) MW.toast('浏览器无法读取此编码，推荐 MP4（H.264）或 WebM', 'warn'); done(); };
          video.src = url;
        };
        const paintVol = () => { volVal.textContent = Number(vol.value) ? vol.value : '静音'; const p = Number(vol.value) + '%'; vol.style.setProperty('--fill', p); };
        paintVol();
        vol.oninput = paintVol;
        box.querySelectorAll('[data-vmode]').forEach((b) => b.onclick = () => {
          mode = b.dataset.vmode;
          box.querySelectorAll('[data-vmode]').forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on); });
          $('#vdScaleWrap').hidden = mode !== 'video.insert';
          $('#vdNote').textContent = mode === 'video.play'
            ? '整屏视频插在当前句前，剧情顺延；背景和画中画则从播放头精确开始。'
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
        box.querySelector(`[data-vmode="${modes.some(([k])=>k===preferred)?preferred:'video.bg'}"]`)?.click();
        // 工程目录里的视频列出来当候选
        MW.api.perfVideos().then((r) => {
          const list = r.videos || [];
          $('#vdList').innerHTML = list.map((v) => `<option value="${esc(v.path)}">${esc(v.name)}${v.mb != null ? ' · ' + v.mb + ' MB' : ''}</option>`).join('');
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
        ok.onclick = async () => {
          if (loading) return;
          let src = source.value.trim();
          const file = fileInput.files[0];
          const seconds = Number(sec.value);
          if (!src && !file) return MW.toast('先选视频文件', 'warn');
          if (!Number.isFinite(seconds) || seconds < .1 || seconds > 36000) return MW.toast('请填写 0.1 到 36000 秒', 'warn');
          const doc = MW.S.doc, head=MW.S.time, selection=MW.S.selection.line;
          MW.pause();
          loading = true; ok.disabled = true;
          try {
            if (file) {
              ok.textContent = '正在复制视频…';
              const reply = await fetch('/api/perf/upload-video?name=' + encodeURIComponent(file.name), { method:'POST', headers:{'X-MW-Video':'1'}, body:file });
              const r = await reply.json();
              if (!reply.ok || !r.ok) throw new Error(r.error?.message || '视频复制失败');
              src = r.path;
              fileInput.value = ''; source.value = src;
            }
            if (!ok.isConnected || !box.closest('.open') || MW.S.doc !== doc) return;
            const params = { src, in:String(clamp(Number($('#vdIn').value),0,36000)), rate:$('#vdRate').value, dur: String(Math.max(1, Math.round(seconds * fps))), loop: loop ? '1' : '0', volume: String(Number(vol.value)) };
            if (mode === 'video.insert') Object.assign(params, { scale, x:'1500', y:'300' });
            const stmts=MW.S.tl.stmts;
            const main=stmts.filter(s=>s.block==null && s.advances && s.frames>0 && s.start<=head).at(-1);
            const block=MW.S.tl.blocks?.find(b=>!b.background && b.start<=head && head<b.end);
            let at=main?.line||0;
            if (mode!=='video.play') {
              if(block){at=block.firstLine; params.at=String(head-block.start);}
              else params.at=String(head-(main?.start||0));
            }else {
              at=Math.max(0,(selection||main?.line||1)-1);
              while(at && /^\s*<at>:/i.test(MW.getLine(at)))at--;
            }
            const { line } = await MW.api.perfRender(mode, params);
            if (!ok.isConnected || !box.closest('.open') || MW.S.doc!==doc) return;
            MW.Dialogs.close();
            await MW.mutateScript(a=>{a.splice(at,0,line)},'加视频',{select:at+1});
            const inserted=MW.stmtOfLine(at+1);MW.selectLine(at+1);
            if(MW.S.mode==='stage') MW.Perf.editLine(at+1);
            if(MW.S.mode==='avg') MW.AVG.enter();
            MW.toast(inserted ? '已插入视频 · Ctrl+Z 可撤销' : '没有插入视频', inserted ? 'ok' : 'warn');
          } catch (e) { MW.toast(e.message, 'warn'); }
          finally { loading = false; ok.disabled = false; ok.textContent = '插入视频'; }
        };
      },
    });
  }

  MW.Timeline = {
    init, render, tick, setZoom, fit, layoutChanged, rulerWindow, openAddVideo, trimLine, moveLineStart, setLineTrack,
    get zoom() { return zoom; },
  };
})();
