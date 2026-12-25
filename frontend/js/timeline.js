/* 摸工坊 · 时间轴 */
(function () {
  'use strict';
  const MW = window.MW;
  const { clamp, esc, fmtTime, icon } = MW;

  let zoom = clamp(Number(localStorage.getItem('mw.tlZoom')) || 64, .001, 220);
  let rulerEl, lanesEl, gutterEl, contentEl, playheadEl, scrollEl;
  let dragging = null;
  let selectedClip = null, sequenceScope = null, clipClipboard = null;
  let timelineActive = false, suppressClipClick = false;
  let dropHintEl = null;
  let markListSig = '';

  /* ---------------- 时间轴打标（工程级，随 .emprojects / .rgpj 保存） ----------------
   * 标记只记录帧位置、名称、颜色，用于快速跳转；不改剧本、不参与编译和画面。 */
  const MARK_COLORS = ['#e8b55b', '#e06c75', '#61afef', '#98c379', '#c678dd', '#56b6c2'];
  const markersCtrl = MW.Features.Timeline.createMarkers({ MARK_COLORS, clamp, esc, fmtTime, totalFrames, locate });
  function sanitizeMarkers(list) { return markersCtrl.sanitizeMarkers(list); }
  function markersOf(doc = MW.S.doc) { return markersCtrl.markersOf(doc); }
  function markerById(id) { return markersCtrl.markerById(id); }
  function maxMarkerFrame() { return markersCtrl.maxMarkerFrame(); }
  function writeMarkers(next, label) { return markersCtrl.writeMarkers(next, label); }
  function jumpToMarker(id, opts = {}) { return markersCtrl.jumpToMarker(id, opts); }
  function jumpMarker(dir = 1) { return markersCtrl.jumpMarker(dir); }
  function addMarkerAt(frame, opts = {}) { return markersCtrl.addMarkerAt(frame, opts); }
  function updateMarker(id, patch = {}) { return markersCtrl.updateMarker(id, patch); }
  function removeMarker(id) { return markersCtrl.removeMarker(id); }
  function editMarker(id) { return markersCtrl.editMarker(id); }
  function markerFlagHTML(m, tl) {
    const frame = clamp(m.frame, 0, Math.max(0, (tl?.totalFrames || 0) - 1));
    const fps = tl?.fps || 30;
    const short = m.name.length > 6 ? m.name.slice(0, 6) + '…' : m.name;
    return `<button type="button" class="tl-mark" data-marker-id="${esc(m.id)}" style="left:${frameToX(frame)}px" title="${esc(m.name)} · ${esc(fmtTime(frame, fps))}（单击跳转 · 双击编辑 · 右键更多）" aria-label="标记 ${esc(m.name)}，${esc(fmtTime(frame, fps))}"><span class="tl-mark-flag" style="background:${m.color};color:#1b1712">${esc(short)}</span></button>`;
  }

  /* ---------------- 图层轴显示模式（只记忆在 localStorage，不写剧本） ----------------
   * all   = 显示全部已有图层轨道（默认，保持与既有验收一致）
   * hide  = 隐藏常驻立绘/常驻气泡等辅助槽位，保留动态角色立绘与对话气泡
   * focus = 只看某一层（mw.tlLayerFocus），其余图层轨暂时收起
   * 非图层轨道（章节/台词/轨道/演出事件…）在所有模式下始终显示。 */
  const LAYER_MODE_KEY = 'mw.tlLayerMode';
  const LAYER_FOCUS_KEY = 'mw.tlLayerFocus';
  const layerModeCtrl = MW.Features.Timeline.createLayerMode({
    $: MW.$, esc, LAYER_MODE_KEY, LAYER_FOCUS_KEY, render,
  });
  const {
    readLayerMode, writeLayerMode, isAuxLayerKey, layerLaneVisible,
    layerLabelInfo, toggleLayerFocus, syncLayerModeControl,
  } = layerModeCtrl;
  function enterSequence(line){
    const c=MW.S.tl?.sequences?.find(x=>x.firstLine===line);
    sequenceScope=c?.id||'all';MW.S.ui.timelineMode='pro';render();
    if(c){MW.selectLine(c.firstLine+1,{seek:false});setZoom(scrollEl.clientWidth*.8*MW.S.tl.fps/c.frames);locate(c.start);}
    else fit();
  }

  /* ---------------- 轨道状态：小眼睛（停用）/ 锁 ----------------
   * 状态写进剧本注释行，跟回声扩展注释走同一套：# mw-track:2 mute=1 lock=0
   * 这样所有模式看到的是同一份真实剧本，切换/导出/导入都同步。
   * mute = 停用预览演出，保留位置；lock = 禁止时间轴修改。 */
  const TRACK_LIMIT = 64;
  const TRACK_MARK = /^\s*#\s*mw-track:(\d+)(.*)$/i;
  // 自定义轨道可以放到的舞台层级
  const CUSTOM_LAYERS = [['below-bg', '背景下方'], ['above-bg', '背景上方'], ['below-sprite', '立绘下方'], ['above-sprite', '立绘上方'], ['above-bubble', '气泡上方'], ['top', '最顶层']];
  const CUSTOM_LAYER_LABEL = Object.fromEntries(CUSTOM_LAYERS);
  const trackStateCtrl = MW.Features.Timeline.createTrackState({ CUSTOM_LAYERS, CUSTOM_LAYER_LABEL, TRACK_LIMIT, TRACK_MARK });
  /** 把自定义轨道按层级插入 config.zorder（X<轨道号>），保证舞台按所选层级绘制。 */
  function syncCustomZorder(doc) { return trackStateCtrl.syncCustomZorder(doc); }
  const TrackState = (MW.TrackState = {
    ...trackStateCtrl.TrackState,
    async addCustom(name, layer) { return trackStateCtrl.TrackState.addCustom(name, layer); },
    async removeCustom(n) { return trackStateCtrl.TrackState.removeCustom(n); },
    async reorderCustom(ns) { return trackStateCtrl.TrackState.reorderCustom(ns); },
  });
  MW.syncCustomZorder = syncCustomZorder;

  // 音频分类沿用播放器。内核会按并行事件切开同一句，录音只铺一次。
  const audioCache=new WeakMap();
  function soundInfo(seg){
    const raw=seg.raw||MW.getLine(seg.line),cached=audioCache.get(seg);
    const rule=seg.dialogue?MW.SoundMagic.rules().get(seg.line):null;
    if(cached?.raw===raw&&cached.rule===rule)return cached;
    const tracks=rule||seg.audio?.length||seg.scene?.sfx?.length?MW.Sound.tracks(seg):[],recorded=tracks.find(t=>t.voice);
    const pending=!tracks.noSpeech&&!recorded&&seg.dialogue&&/\{\*[^{}]*\}/.test(raw);
    const result={raw,tracks,recorded,pending,rule};audioCache.set(seg,result);return result;
  }
  /* ---------------- 台词行内音效框 `{名字}` / `{名字;延迟帧}` ---------------- */
  const cleanSoundName = (s) => String(s == null ? '' : s).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  /* 音效块按音频实际长度铺开：时长由 MW.SoundDuration 按素材缓存（和剧本卡片共用一份）。
     没量到之前先画最窄的占位，量到后重画一次；量不出来（没有文件 / 格式解不了）保持原来的 0.28 秒窄条。 */
  let soundSubscribed = false;
  function soundSeconds(name) {
    const SD = MW.SoundDuration;
    if (!SD) return 0;
    const path = SD.pathOf(name);
    const known = SD.seconds(path);
    if (known || !path) return known;
    if (!soundSubscribed) {
      soundSubscribed = true;
      SD.subscribe(MW.debounce(() => { if (MW.S.mode === 'pro') render(); }, 180));
    }
    SD.measure(path);
    return 0;
  }
  const soundLength = (seconds) => (seconds ? ` · 长 ${MW.Features.Editor.formatSoundSeconds ? MW.Features.Editor.formatSoundSeconds(seconds) : seconds.toFixed(1) + 's'}` : '');
  const isVoiceSound = (box) => { const nm = cleanSoundName(box.name); return box.star || /^@?voice[:/]/i.test(nm) || nm.startsWith('@/voice') || nm.startsWith('@/convert') || nm.includes('/') || nm.includes('\\'); };
  function soundBoxes(raw) {
    const out = [];
    String(raw || '').replace(/\{([^{}]*)\}/g, (full, inner, index) => {
      const parts = String(inner).split(';');
      const nameRaw = String(parts[0] || '').trim();
      const tail = String(parts[1] || '').trim();
      out.push({ index, nameRaw, name: cleanSoundName(nameRaw), tail, delay: /^\d+$/.test(tail) ? Number(tail) : 0, star: tail.startsWith('*'), full });
      return full;
    });
    return out;
  }
  function updateSoundBoxDelay(raw, tokenIndex, delay) {
    let i = -1;
    return String(raw || '').replace(/\{([^{}]*)\}/g, (full, inner) => {
      i++;
      if (i !== tokenIndex) return full;
      const parts = String(inner).split(';');
      const name = parts[0] || '';
      const tail = delay > 0 ? ';' + Math.round(delay) : '';
      return '{' + name + tail + '}';
    });
  }
  function removeSoundBox(raw, tokenIndex) {
    let i = -1;
    return String(raw || '').replace(/\{([^{}]*)\}/g, (full) => { i++; return i === tokenIndex ? '' : full; });
  }
  function appendSoundBox(raw, name, delay) {
    const line = String(raw || '');
    const ws = line.match(/\s*$/)[0];
    const body = line.slice(0, line.length - ws.length);
    const m = body.match(/^(\[[^\]]+\](?:<[^>]*>)?:)([\s\S]*?)((?:<[^>]+>)*(?:\{[^{}]*\})*)$/);
    if (!m || !name || /[\r\n]/.test(name)) return null;
    const token = '{' + name + (delay > 0 ? ';' + Math.round(delay) : '') + '}';
    return m[1] + m[2] + m[3] + token + ws;
  }
  function dialogSegmentAtFrame(frame) {
    const segs = ((MW.S.tl && MW.S.tl.segments) || []).filter((s) => s && s.dialogue && s.frames > 0);
    if (!segs.length) return null;
    const at = segs.find((s) => { const a = s.stmtStart ?? s.start; return frame >= a && frame < a + Math.max(1, s.frames); });
    if (at) return at;
    let best = null, dist = Infinity;
    for (const s of segs) {
      const a = s.stmtStart ?? s.start, d = frame < a ? a - frame : Math.max(0, frame - (a + Math.max(1, s.frames) - 1));
      if (d < dist) { dist = d; best = s; }
    }
    return best;
  }
  function replayLabel(scene){
    const dice=scene.dice?.items.map(roll=>`${roll.label} D${roll.faces} → ${roll.roll} ${roll.level}`)||[];
    const hp=Object.entries(scene.hp||{}).map(([name,v])=>`${name} 血量 ${v.begin} → ${v.finish}`);
    return [...dice,...hp].join(' · ');
  }
  /* ---------------- 层级轨道树（已抽离至 features/timeline/hierarchy.js） ---------------- */
  const hierarchyCtrl = MW.Features.Timeline.createHierarchy({
    layerLabelInfo, soundInfo, TrackState, TRACK_LIMIT, CUSTOM_LAYER_LABEL,
    esc, icon, $: MW.$, layerLaneVisible, render, getLanesEl: () => lanesEl,
  });
  const {
    expandedNodes, nodeExpanded, toggleExpand, scriptDisplayName, spriteLayerKey, bubbleLayerKey,
    buildHierarchy, lanes, registerLaneProvider, filterTokens, laneMatchesFilter, filterTreeNode,
    applyLayerModeNode, collectRows, buildGutterHTML,
  } = hierarchyCtrl;

  /** 一行剧本的短标签（时间轴片段上用） */
  function lineLabel(line, max = 18) {
    const p = MW.parseLine(MW.getLine(line));
    if (p.type === 'dialog') { const s = MW.plain(p.text || '') || '（空白台词）'; return s.length > max ? s.slice(0, max) + '…' : s; }
    if (p.type === 'place') return (p.what === 'background' ? '背景 · ' : '') + String(p.target || '').slice(0, max);
    if (p.cmd==='compose') { const c=MW.ShowSyntax?.composeInfo(MW.getLine(line)); return '模板 · '+(c?.name||''); }
    const raw = MW.CommandZh.show(MW.getLine(line).trim());
    if (p.cmd==='video') { const c=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===line); if(c)return cueLabel(c); }
    const layerCue = (MW.S.tl?.cues || []).find((c) => c.line === line && (c.kind === 'image' || c.kind === 'audio' || c.kind === 'video'));
    if (layerCue && /^\s*<fx:layer\./i.test(MW.getLine(line))) return cueLabel(layerCue);
    return raw.length > max ? raw.slice(0, max) + '…' : raw || '空行';
  }

  const showSyntaxCtrl = MW.Features.Timeline.createShowSyntax({ frameToX });
  const {
    showAction, isVideoLine, showTokens, setShowTime, showTime,
    atTokens, atBefore, atTrack, atDuration, atTime, placeClip,
  } = showSyntaxCtrl;
  const clipReplaceCtrl = MW.Features.Timeline.createClipReplace({
    getSelectedClip: () => selectedClip, showAction, isVideoLine, showTokens,
  });
  const {
    replaceVideoInParam, replaceVideoSrc, rawMatchesPick, previousLineMatching,
    resolveLibraryTargetLine, canReplaceTimelineClip, replaceTimelineClipFromLibrary,
  } = clipReplaceCtrl;
  MW.canReplaceTimelineClip = canReplaceTimelineClip;
  MW.replaceTimelineClipFromLibrary = replaceTimelineClipFromLibrary;

  /** 演出事件的短标签：粒子 · rain_m / 镜头 · push / … */
  function cueLabel(c) {
    const P = c.params || {};
    if (c.id === 'line.fade') return '句子演出 · 立绘淡入';
    if(c.kind==='compose') return ['模板',P.name,MW.SceneEngine.describe(MW.getLine(c.line))].filter(Boolean).join(' · ');
    if(c.kind==='video') return (({insert:'画中画',bg:'背景',play:'整屏'})[P.mode]||'视频')+' · '+String(P.src||'').split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,'');
    if(c.kind==='image') return '图片 · '+String(P.src||'').split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,'');
    if(c.kind==='audio') return '声音 · '+String(P.src||'').split(/[\\/]/).pop().replace(/-[a-f0-9]{16}(?=\.)/i,'');
    const names = { particle: '粒子', camera: '镜头', act: '立绘', fx: '特效', curtain: '幕布', video: '视频', title: '文字' };
    const base = P.preset || P.mode || (c.kind === 'video' ? String(P.src || '').split(/[\\/]/).pop() : '') || String(c.id || '').split('.').pop();
    return (names[c.kind] || MW.CommandZh.tag(c.kind)) + ' · ' + MW.CommandZh.effect(c.kind,base,c.id);
  }

  function init() {
    rulerEl = MW.$('#tlRuler');
    lanesEl = MW.$('#tlLanes');
    gutterEl = MW.$('#tlGutter');
    contentEl = MW.$('#tlContent');
    playheadEl = MW.$('#playhead');
    scrollEl = MW.$('#tlScroll');
    if (contentEl && !dropHintEl) {
      dropHintEl = document.createElement('div');
      dropHintEl.className = 'tl-drop-line';
      dropHintEl.hidden = true;
      contentEl.appendChild(dropHintEl);
    }
    bind();
    MW.on('compiled', onCompiled);
    MW.on('edit-source',()=>{selectedClip=null;sequenceScope=null;clipClipboard=null;});
    let lastSelection=null;
    MW.on('project',()=>{lastSelection=null;manualPan=false;markListSig='';});
    MW.on('markers',()=>{if(MW.S.mode==='pro')render();});
    MW.on('playing',()=>{manualPan=false;});
    // 播放时主动翻看别处，直到下次播放或明确定位才继续跟随。
    const hold=()=>{if(MW.S.playing)manualPan=true;};
    for(const el of [scrollEl,gutterEl])el.addEventListener('wheel',hold,{passive:true});
    scrollEl.addEventListener('pointerdown',hold);
    MW.on('selection', event => {
      if (MW.S.mode !== 'pro') return;
      if (selectedClip && Number(selectedClip.line) !== Number(MW.S.selection.line)) selectedClip = null;
      lastSelection=MW.S.selection.line;
      markSelected(); markCutSelection();
      if(event?.reveal&&!event.seek){manualPan=false;scrollToSelection();}
    });
    MW.on('tick', tick);
    MW.on('doc', change=>{if(!change?.willCompile)render();});
    MW.on('mode',()=>{
      if(MW.S.mode!=='pro')return;
      followOnOpen=lastSelection!==MW.S.selection.line;lastSelection=MW.S.selection.line;render();
    });
    MW.on('command-language', render);
    MW.on('view', render);
    document.addEventListener('pointerdown', (e) => {
      timelineActive = !!(e.target && e.target.closest && e.target.closest('#timelineWrap'));
    }, true);
    document.addEventListener('keydown', (e) => {
      if (MW.S.mode !== 'pro' || e.defaultPrevented || e.isComposing) return;
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (['input', 'textarea', 'select'].includes(tag) || (e.target && e.target.isContentEditable)) return;
      if (e.target && e.target.closest && e.target.closest('#modalRoot.open,#cmdkRoot')) return;
      const mod = e.ctrlKey || e.metaKey, k = String(e.key).toLowerCase();
      // 打标：M 在播放头打标；Shift+M 下一处；Ctrl+Shift+M 上一处（循环）。
      if (mod && e.shiftKey && !e.altKey && k === 'm') { e.preventDefault(); e.stopPropagation(); jumpMarker(-1); return; }
      if (!mod && !e.altKey && e.shiftKey && k === 'm') { e.preventDefault(); e.stopPropagation(); jumpMarker(1); return; }
      if (!mod && !e.altKey && !e.shiftKey && k === 'm') { e.preventDefault(); e.stopPropagation(); addMarkerAt(MW.S.time); return; }
      // PR：Ctrl+K = 添加编辑点（切播放头所在片段；选中片段在播放头下则只切它）；Ctrl+Shift+K = 所有轨全切。
      if (mod && !e.altKey && k === 'k') {
        e.preventDefault(); e.stopPropagation(); addEditAtPlayhead(e.shiftKey); return;
      }
      // PR 工具快捷键：V 选择工具、C 切换剃刀裁切工具、Esc 退出剃刀模式。
      if (!mod && !e.altKey && !e.shiftKey && k === 'v') {
        e.preventDefault(); e.stopPropagation(); toolRailCtrl.setTool('select'); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && k === 'c') {
        e.preventDefault(); e.stopPropagation();
        const next = toolRailCtrl.getTool() === 'razor' ? 'select' : 'razor';
        toolRailCtrl.setTool(next);
        MW.toast(next === 'razor' ? '剃刀工具已开启：点击片段即可在该位置裁切（V / Esc 返回选择）' : '已切换为选择工具', 'ok', 1500);
        return;
      }
      if (e.key === 'Escape' && toolRailCtrl.getTool() === 'razor') {
        e.preventDefault(); e.stopPropagation(); toolRailCtrl.setTool('select'); return;
      }
      // Alt+G 快速定位目标轨道（在 pro 模式下全局可用，不再劫持单键 G 网格开关）
      if (e.altKey && !mod && !e.shiftKey && k === 'g') {
        e.preventDefault(); e.stopPropagation(); openQuickJump(); return;
      }
      const inTimeline = timelineActive || (e.target && e.target.closest && e.target.closest('#timelineWrap'));
      if (!inTimeline) return;
      if (mod && !e.altKey && !e.shiftKey && k === 'c') {
        if (selectedClip) { e.preventDefault(); e.stopPropagation(); copySelectedClip(); }
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && k === 'x') {
        if (selectedClip) { e.preventDefault(); e.stopPropagation(); copySelectedClip(); deleteSelectedClip(); }
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && k === 'v') {
        if (clipClipboard) { e.preventDefault(); e.stopPropagation(); pasteTimelineClip(); }
        return;
      }
      if (!mod && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace') && selectedClip) {
        e.preventDefault(); e.stopPropagation(); deleteSelectedClip(); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && k === 's') {
        e.preventDefault(); e.stopPropagation();
        const btn = MW.$('#snapBtn'); if (btn) btn.click();
        return;
      }
      if (!mod && !e.altKey && !e.shiftKey && (e.key === '+' || e.key === '=')) {
        e.preventDefault(); e.stopPropagation(); setZoom(zoom * 1.25); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && e.key === '-') {
        e.preventDefault(); e.stopPropagation(); setZoom(zoom / 1.25); return;
      }
      if (!mod && !e.altKey && !e.shiftKey && e.key === '\\') {
        e.preventDefault(); e.stopPropagation(); fit(); return;
      }
    }, true);
    const qjBtn = MW.$('#tlQuickJumpBtn');
    if (qjBtn) qjBtn.onclick = () => openQuickJump();
    toolRailCtrl.init();
    render();
  }

  function totalFrames() { return MW.S.tl ? MW.S.tl.totalFrames : 0; }
  function pxPerFrame() { return zoom / (MW.S.tl ? MW.S.tl.fps : 30); }
  function frameToX(f) { return f * pxPerFrame(); }
  function xToFrame(x) { return Math.round(x / pxPerFrame()); }
  function contentWidth() {
    // 自定义轨道上的循环视频可以拉得比剧情长：内容宽度要跟着最晚片段延伸
    const tl = MW.S.tl;
    const last = Math.max(totalFrames(), ...((tl && tl.cues) || []).map((c) => (c.start || 0) + (c.frames || 0) + 30));
    return Math.max(scrollEl.clientWidth, frameToX(last) + 160);
  }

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
    return function drawTicks(snapshot){
      const left=snapshot?.left??scroller.scrollLeft, width=Math.max(snapshot?.width??scroller.clientWidth,640), stride=step*unit;
      const a=Math.max(0,Math.floor(left/stride)),b=Math.min(count,Math.ceil((left+width)/stride)+1);
      if(a>=first&&b<=last)return;
      const pad=Math.ceil(width/stride);
      first=Math.max(0,a-pad);last=Math.min(count,b+pad);
      let html='';for(let i=first;i<last;i++)html+=makeTick(i*step,i);
      holder.innerHTML=html;
    };
  }
  let refreshTicks, followOnOpen=false,clipWindow=null,manualPan=false;
  // 长稿只建立当前视窗和左右各两屏的详细片段。搜索、吸附、剪辑仍用完整时间轴。
  function inWindow(s){
    return !clipWindow||s.start<=clipWindow.end&&(s.end??s.start+(s.frames||30))>=clipWindow.start;
  }
  function refreshWindow(){
    if(!clipWindow||dragging||MW.S.mode!=='pro')return;
    const left=scrollEl.scrollLeft,width=scrollEl.clientWidth;
    if(left<clipWindow.left||left+width>clipWindow.right)render();
  }
  /* ---------------- 全片导航条（已抽离至 features/timeline/timeline-map.js） ---------------- */
  const timelineMapCtrl = MW.Features.Timeline.createTimelineMap({
    $: MW.$, clamp, fmtTime, totalFrames, frameToX, locate, fit, setZoom,
    getZoom: () => zoom, getScrollEl: () => scrollEl, refreshTicks: () => refreshTicks?.(),
    jumpToMarker, updateMarkerSelect,
  });
  const { showViewport, updateMap, bindMap, markTimeline } = timelineMapCtrl;
  function updateMarkerSelect(tl) {
    const pick = MW.$('#tlMarkList');
    if (!pick) return;
    const fps = tl?.fps || 30;
    const list = markersOf();
    const sig = JSON.stringify(list.map(m => [m.id, m.frame, m.name, m.color])) + '|' + fps;
    if (sig === markListSig) return;
    markListSig = sig;
    pick.replaceChildren(new Option('标记跳转', ''));
    list.forEach(m => pick.add(new Option(`${m.name} · ${fmtTime(clamp(m.frame, 0, Math.max(0, (tl?.totalFrames || 0) - 1)), fps)}`, m.id)));
    pick.disabled = !list.length;
    if (!list.length) pick.value = '';
  }
  function layoutChanged(){
    if(!scrollEl||MW.S.mode!=='pro')return;
    contentEl.style.width=contentWidth()+'px';
    if(followOnOpen && scrollEl.clientWidth){followOnOpen=false;scrollToSelection();}
    refreshTicks?.();showViewport();refreshWindow();
  }
  function refreshRuler(tl,w,snapshot){
    const step=chooseStep();
    let ticks='<div class="tl-ticks"></div>';
    const chapters = (tl.chapters && tl.chapters.length) ? tl.chapters : [{ title: (MW.S.source && MW.S.source.episode) || '全片', start: 0, end: tl.totalFrames, line: 0 }];
    chapters.forEach((c) => {
      const x = frameToX(c.start), ww = frameToX(c.end - c.start);
      if(ww<22)return; // 过短的章节可从全片导航选择，不让文字挤压相邻章节。
      ticks += `<div class="chapter-span" style="left:${x}px;width:${ww}px">${esc(c.title)}</div>`;
    });
    markersOf().forEach((m) => { ticks += markerFlagHTML(m, tl); });
    rulerEl.innerHTML = ticks;
    refreshTicks=rulerWindow(scrollEl,rulerEl.firstElementChild,tl.totalFrames/tl.fps,step,zoom,(s,i)=>{
      const major=i%2===0;
      return `<div class="tick ${major?'major':''}" style="left:${s*zoom}px">${major?`<span>${fmtTick(s)}</span>`:''}</div>`;
    });

    const left=snapshot?.left??scrollEl.scrollLeft,view=Math.max(snapshot?.width??scrollEl.clientWidth,640);
    clipWindow=tl.stmts.length>160&&w>view*4?{
      left:left-view,right:left+2*view,start:xToFrame(left-2*view),end:xToFrame(left+3*view)
    }:null;
  }
  // 只有时长变化时，轨道树、分组、焦点和行号仍然有效。沿用现有容器，
  // 只替换发生了几何或内容变化的片段；所有轨道处理完才校正一次选中态。
  function refreshTiming(){
    // 轨道高度和数量不变：先一次读完视窗，避免写完每组 DOM 都强制浏览器排版。
    const tl=MW.S.tl,width=scrollEl.clientWidth,w=Math.max(width,frameToX(totalFrames())+160);
    const snapshot={width,left:Math.min(scrollEl.scrollLeft,w-width)};
    contentEl.style.width=w+'px';
    updateMap(tl,snapshot);refreshRuler(tl,w,snapshot);
    for(const el of lanesEl.querySelectorAll('[data-lane]')){
      // 顺排文本移时不会新增调整效果。依据整轨合并结果，而非当前可见窗口判断空轨。
      if(el.dataset.lane==='adjust'&&isAdjustEmpty())continue;
      refreshLane(el,true);
    }
    refreshTicks(snapshot);markSelected();markCutSelection();tick();
  }
  function refreshLane(el,batch=false){
    if(!el)return;
    const lane=el.dataset.lane;
    const html=clipsFor(lane,MW.S.tl.segments)||`<div class="lane-empty">本集没有${lane==='main'?'主线':'该类'}片段</div>`;
    if(el._source===html)return;
    el.innerHTML=html;el._source=html;lanesEl._content='patched';
    if(!batch){markSelected();markCutSelection();}
  }
  function refreshLook(change){
    const a=change.previous.scene,b=change.segments[0].scene;
    const changed=b.sprites.filter((sp,i)=>sp.alpha!==a.sprites[i].alpha);
    // 过零可能创建或删除整条立绘轨，否则只需要重新合并有变化的槽位。
    if(b.sprites.some((sp,i)=>(sp.alpha>0)!==(a.sprites[i].alpha>0)))return render();
    markTimeline(MW.S.tl);
    for(const key of new Set(changed.map(spriteLayerKey)))refreshLane(lanesEl.querySelector(`[data-lane="layer:${key}"]`));
    if(changed.length)refreshLane(lanesEl.querySelector('[data-lane="cast"]'));
    if(['grade','dim','vignette','flash','glitch','shake'].some(k=>a[k]!==b[k])
        ||Object.keys(b.weather).some(k=>a.weather[k]!==b.weather[k]))refreshLane(lanesEl.querySelector('[data-lane="adjust"]'));
  }
  function onCompiled(change){
    if(MW.S.mode!=='pro'||!lanesEl)return;
    if(MW.S.tl?.sequences?.length)return render();
    if(change?.kind==='appearance'&&lanesEl._content)return refreshLook(change);
    if(change?.kind!=='text'||!lanesEl._content)return render();
    if(change.shift)return refreshTiming();
    const s=change.segments[0];
    if(!s||s.track||s.scene.title)return render();
    markTimeline(MW.S.tl);
    // 同时长台词不改变所有轨道的几何。主轨就地更新，气泡可能和左右邻居合并或拆开。
    for(const clip of lanesEl.querySelectorAll(`.clip[data-line="${s.line}"]`)){
      const lane=clip.closest('[data-lane]')?.dataset.lane;
      if(lane!=='main'&&lane!=='dialog')continue;
      clip.closest('[data-lane]')._source=null;
      clip.querySelector('.cl-label').textContent=lane==='main'?lineLabel(s.line):s.label;
      clip.title=(lane==='main'?lineLabel(s.line,40):s.label)+' · '+fmtTime(s.start,MW.S.tl.fps);
    }
    refreshLane(lanesEl.querySelector('[data-lane="layer:Bb"]'));
    // 完整渲染不能拿局部改写前的模板做相等判断。
    lanesEl._content='patched';tick();
  }

  function render() {
    if (!rulerEl || MW.S.mode!=='pro') return;
    const tl = MW.S.tl;
    const w = contentWidth();
    contentEl.style.width = w + 'px';
    updateMap(tl);
    const seq=tl?.sequences||[],scope=seq.find(c=>c.id===sequenceScope);
    const toggle=MW.$('#tlSequenceScope');toggle.hidden=!seq.length;toggle.textContent=scope?'返回总览':sequenceScope==='all'?'全部展开':'收起剧本';
    const allTracks = MW.S.ui.timelineMode === 'pro';
    const tree = buildHierarchy();
    const layerKeys = [...new Set(tree.flat.filter((l) => l.layerKey).map((l) => l.layerKey))];
    const storedLayerMode = readLayerMode();
    const layerMode = storedLayerMode.mode === 'focus' && !layerKeys.includes(storedLayerMode.focus)
      ? { mode: 'all', focus: '' } : storedLayerMode;
    syncLayerModeControl(layerKeys, layerMode);
    const tokens = filterTokens();
    const outerNodes = tree.outer.filter((l) => layerLaneVisible(l, layerMode)
      && (!tokens || l.id.startsWith('seq:') || laneMatchesFilter(l)));
    const rootFiltered = (seq.length && sequenceScope === 'all')
      ? null
      : filterTreeNode(applyLayerModeNode(tree.root, layerMode));
    const rows = [];
    for (const l of outerNodes) rows.push({ node: l, hidden: false, depth: 0, expanded: true, isParent: false });
    if (rootFiltered) collectRows(rootFiltered, false, 0, allTracks, rows);
    const ts = TrackState.read();
    // gutter：父行（根/分组）带展开箭头与 aria-expanded；并行轨带小眼睛/锁；图层轨带“只看此层”。
    const gutter = buildGutterHTML(rows, { ts, layerMode, allTracks });
    if(gutterEl._source!==gutter){gutterEl.innerHTML=gutter;gutterEl._source=gutter;}
    if (!tl || !tl.segments.length) {
      clipWindow=null;refreshTicks=null;rulerEl.innerHTML = '';lanesEl._content=null;tick();
      lanesEl.innerHTML = '<div class="tl-empty">写第一句台词后，这里会长出可拖的时间轴 <button type="button" class="btn small ghost" data-tl-empty-add="1">写第一句台词</button></div>';
      const addEmptyBtn = lanesEl.querySelector('[data-tl-empty-add]');
      if (addEmptyBtn) addEmptyBtn.onclick = () => MW.$('#addLineBtn')?.click();
      playheadEl.style.left = '0px';
      return;
    }
    refreshRuler(tl,w);
    const segs = tl.segments;
    const html = rows.map((r) => {
      const l = r.node, hiddenAttr = r.hidden ? ' hidden' : '', style = `height:${l.h}px`;
      if (l.kind === 'group') {
        const n = (l.children || []).length;
        return `<div class="tl-lane tl-group-row lane-group"${hiddenAttr} style="${style}" data-group="${esc(l.group)}" data-group-toggle="${esc(l.group)}" role="button" tabindex="0" aria-expanded="${r.expanded}"><span class="tl-group-hint">${r.expanded ? '已展开' : '点击展开'} · ${n} 条子轨道</span></div>`;
      }
      if (l.kind === 'root') {
        const clips = clipsFor('main', segs) || '<div class="lane-empty">本集没有主线片段</div>';
        return `<div class="tl-lane tl-root-lane tl-group-row"${hiddenAttr} style="${style}" data-lane="main" data-group="root" data-group-toggle="root" aria-expanded="${r.expanded}">${clips}</div>`;
      }
      const clips = clipsFor(l.id, segs);
      const fill = clips || '<div class="lane-empty">本集没有该类片段</div>';
      return `<div class="tl-lane"${hiddenAttr} style="${style}" data-lane="${esc(l.id)}">${fill}</div>`;
    }).join('');
    if(lanesEl._content!==html||lanesEl.querySelector('.tl-empty')){
      lanesEl.innerHTML=html;lanesEl._content=html;
    }
    if(scope)for(const clip of lanesEl.querySelectorAll('.clip[data-line]')){
      const n=+clip.dataset.line;clip.hidden=!clip.hasAttribute('data-sequence')&&(n<scope.firstLine||n>scope.lastLine);
    }else for(const clip of lanesEl.querySelectorAll('.clip[hidden]'))clip.hidden=false;
    if(followOnOpen&&scrollEl.clientWidth){followOnOpen=false;scrollToSelection();}
    refreshTicks();markSelected();markCutSelection();
    tick();
    updateFoldHint();
    // 轨道名在 .tl-gutter、轨道条在 .tl-scroll，两个兄弟节点：纵向滚动必须同步，否则名与条错行
    if (!scrollEl._syncBound) {
      scrollEl._syncBound = true;
      scrollEl.addEventListener('scroll', () => { if (gutterEl) gutterEl.scrollTop = scrollEl.scrollTop; refreshTicks?.();showViewport();refreshWindow();updateFoldHint(); }, { passive: true });
    }
  }

  function fmtTick(s) {

    if (s < 60) return Math.round(s) + 's';
    return Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
  }

  /* ---------------- 片段模板生成（已抽离至 features/timeline/clip-render.js） ---------------- */
  const clipRenderCtrl = MW.Features.Timeline.createClipRender({
    getZoom: () => zoom, frameToX, esc, fmtTime, inWindow, lineLabel, cueLabel, previousLineMatching,
    replayLabel, soundInfo, soundSeconds, soundLength, TrackState, spriteLayerKey, bubbleLayerKey,
  });
  const { trimHandleHTML, layerContent, renderLane, isAdjustEmpty } = clipRenderCtrl;

  function clipsFor(lane, segs) {
    const tl = MW.S.tl;
    const byIndex = (i) => tl.segments[i];
    const fps = tl.fps;
    if(lane.startsWith('global.'))return tl.cues.filter(c=>c.id===lane).map(c=>`<button type="button" class="clip music" data-global-line="${c.line}" data-global-start="${c.start}" data-global-frames="${c.frames}" style="left:${frameToX(c.start)}px;width:${Math.max(15,frameToX(c.frames))}px" title="${esc(c.params.text||c.params.src)} · ${esc(fmtTime(c.start, fps))} · 拖动调整起始帧，点击编辑"><span class="cl-label">${esc(c.params.text||c.params.src)}</span></button>`).join('');
    if(lane.startsWith('seq:'))return tl.sequences.filter(c=>c.track===+lane.slice(4)).map(c=>
      `<button type="button" class="clip title" data-sequence="${c.firstLine}" data-line="${c.firstLine}" data-seq-start="${c.start}" data-seq-track="${c.track}" data-seq-frames="${c.frames}" style="left:${frameToX(c.start)}px;width:${Math.max(12,frameToX(c.frames))}px" title="${esc(c.name)} · ${c.frames} 帧 · 拖动调整起点/轨道，点击进入细调"><span class="cl-label">${esc(c.name)} · ${c.frames} 帧</span></button>`).join('');
    if (lane === 'audio') return clipsFor('music', segs) + clipsFor('sfx', segs);
    if (lane === 'bg') {
      // 显式时长的背景行独立成片段（拖入/裁剪成 3 秒），其余背景持续到下一次切换
      const runs = [];
      for (const seg of segs) {
        const key = seg.scene.background ? seg.scene.background.key : '(空)';
        const raw = (MW.getLine(seg.line) || '').trim();
        const explicit = /^<background>/i.test(raw) && !!(MW.getOv(seg.line) || {}).duration;
        const last = runs[runs.length - 1];
        if (last && last.key === key && last.end === seg.start && !last.explicit) last.end = seg.end;
        else runs.push({ key, line: seg.line, start: seg.start, end: seg.end, explicit });
      }
      return runs.map((r) => {
        const raw=(MW.getLine(r.line)||'').trim();
        const target=/^<background>/i.test(raw)?r.line:previousLineMatching(r.line,/^<background>(?:<[^>]+>)?\s*:/i);
        return `<div class="clip bg" data-line="${r.line}" data-drag-line="${target||r.line}" style="left:${frameToX(r.start)}px;width:${Math.max(8, frameToX(Math.max(1, r.end - r.start)))}px" title="${esc(r.key)} · 拖动调整起始时间"><span class="cl-label">${esc(r.key)}</span>${trimHandleHTML()}</div>`;
      }).join('');
    }
    if (lane === 'music') {
      // BGM 区间：只取 scene.music 变化，不混入音效；显式时长的 BGM 行独立成片段
      const runs = [];
      for (const seg of segs) {
        const cur = seg.scene?.music ?? null;
        if (!cur) continue;
        const raw = (MW.getLine(seg.line) || '').trim();
        const explicit = /^<BGM>/i.test(raw) && !!(MW.getOv(seg.line) || {}).duration;
        const last = runs[runs.length - 1];
        if (last && last.name === cur && last.end === seg.start && !last.explicit) last.end = seg.end;
        else runs.push({ name: cur, line: seg.line, start: seg.start, end: seg.end, explicit });
      }
      return runs.map((r) => {
        const raw=(MW.getLine(r.line)||'').trim();
        const target=/^<BGM>/i.test(raw)?r.line:previousLineMatching(r.line,/^<BGM>\s*:/i);
        return `<div class="clip music" data-line="${r.line}" data-drag-line="${target||r.line}" style="left:${frameToX(r.start)}px;width:${Math.max(8, frameToX(Math.max(1, r.end - r.start)))}px" title="♪ ${esc(r.name)} · 拖动调整起始时间"><span class="cl-label">♪ ${esc(r.name)}</span>${trimHandleHTML()}</div>`;
      }).join('');
    }
    if (lane === 'sfx') {
      // 音效：优先按内核拆好的音效事件（含延迟与时长），旧产物回退 scene.sfx；
      // data-sfx 指向原文 `{...}` 序号，拖动时可以精确改写该条音效的延迟/所在句。
      const out = [], seen = new Set();
      for (const s of segs) {
        if (!s.frames) continue;
        if (s.stmtStart != null && s.stmtStart !== s.start) continue;
        const raw = MW.getLine(s.line) || '';
        const boxes = soundBoxes(raw);
        const usedBoxes = new Set();
        const claimBox = (name) => {
          const want = cleanSoundName(name);
          let idx = boxes.findIndex((b, i) => !usedBoxes.has(i) && !isVoiceSound(b) && b.name === want);
          if (idx < 0) idx = boxes.findIndex((b, i) => !usedBoxes.has(i) && b.name === want);
          if (idx >= 0) usedBoxes.add(idx);
          return idx;
        };
        const tracks = soundInfo(s).tracks.filter((t) => !t.voice);
        for (const t of tracks) {
          const key = `${s.line}:${t.name}:${t.delay || 0}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const start = s.start + (t.delay || 0);
          const boxIdx = claimBox(t.name);
          const delay = boxIdx >= 0 ? boxes[boxIdx].delay : (t.delay || 0);
          const maxDelay = Math.max(0, (MW.stmtOfLine(s.line)?.frames ?? s.frames ?? 1) - 1);
          const drag = boxIdx >= 0 ? ` data-sfx="${boxIdx}" data-sfx-name="${esc(boxes[boxIdx].nameRaw)}" data-sfx-base="${s.start}" data-sfx-delay="${delay}" data-sfx-max="${maxDelay}"` : '';
          // 星标配音用标注的秒数；普通音效用音频文件的实际长度
          const seconds = t.seconds || soundSeconds(t.name);
          out.push(`<div class="clip sfx" data-line="${s.line}"${drag} style="left:${frameToX(start)}px;width:${Math.max(6, zoom * (seconds || .28))}px" title="音效 ${esc(t.name)} · ${esc(fmtTime(start, fps))}${esc(soundLength(seconds))} · 可左右拖动调整时间"><span class="cl-label">${esc(t.name)}</span></div>`);
        }
        if (!Array.isArray(s.audio) && !tracks.length && (s.scene?.sfx || []).length) {
          for (const rawName of s.scene.sfx) {
            const name = String(rawName).split('/').pop();
            const key = `${s.line}:${rawName}:0`;
            if (seen.has(key)) continue;
            seen.add(key);
            const boxIdx = claimBox(rawName);
            const drag = boxIdx >= 0 ? ` data-sfx="${boxIdx}" data-sfx-name="${esc(boxes[boxIdx].nameRaw)}" data-sfx-base="${s.start}" data-sfx-delay="0" data-sfx-max="${Math.max(0, (MW.stmtOfLine(s.line)?.frames ?? s.frames ?? 1) - 1)}"` : '';
            const seconds = soundSeconds(name);
            out.push(`<div class="clip sfx" data-line="${s.line}"${drag} style="left:${frameToX(s.start)}px;width:${Math.max(6, zoom * (seconds || .28))}px" title="音效 ${esc(name)} · ${esc(fmtTime(s.start, fps))}${esc(soundLength(seconds))} · 可左右拖动调整时间"><span class="cl-label">${esc(name)}</span></div>`);
          }
        }
      }
      return out.join('');
    }
    return renderLane(lane, segs);
  }

  /* ---------------- 选中片段定位/高亮（已抽离至 features/timeline/selection.js） ---------------- */
  const selectionCtrl = MW.Features.Timeline.createSelection({
    getSelectedClip: () => selectedClip, getLanesEl: () => lanesEl, getGutterEl: () => gutterEl,
    getScrollEl: () => scrollEl, contentWidth, xToFrame, clamp, isVideoLine, scrollToTime,
  });
  const { findSelectedClipEl, markSelected, markCutSelection, scrollToSelection, selectedTimeSpan } = selectionCtrl;

  /* ---------------- 任务 4：下方轨道提示 / 快速定位 / 片段快捷编辑（已抽离至 features/timeline/） ---------------- */
  /* ---------------- 片段写回（已抽离至 features/timeline/clip-writeback.js） ---------------- */
  const clipWritebackCtrl = MW.Features.Timeline.createClipWriteback({
    TrackState, TRACK_LIMIT, clamp, showAction, showTime, setShowTime,
    atBefore, atTokens, atTrack, atDuration, atTime,
    getSelectedClip: () => selectedClip, setSelectedClip: (v) => { selectedClip = v; }, render,
  });
  const { timing, setLineTrack, trimLine, trimClipLeft, moveLineStart } = clipWritebackCtrl;

  function countItemsForLane(laneId) {
    const tl = MW.S.tl;
    if (!tl) return 0;
    if (laneId === 'main') return (tl.stmts || []).filter((s) => s.track === 0 && s.frames > 0).length;
    if (laneId.startsWith('trk:')) {
      const t = Number(laneId.slice(4));
      const st = TrackState.get(t);
      if (st.custom) return (tl.cues || []).filter((c) => (c.track || 0) === t && ['image', 'audio', 'video'].includes(c.kind)).length;
      return (tl.stmts || []).filter((s) => s.track === t && s.frames > 0).length;
    }
    if (laneId === 'event') return (tl.cues || []).filter((c) => c.kind !== 'video' && !c.id.startsWith('global.')).length;
    if (laneId === 'video') return (tl.cues || []).filter((c) => c.kind === 'video' && !c.id.startsWith('global.')).length;
    if (laneId === 'music') return (tl.segments || []).filter((s) => s.scene?.music).length;
    if (laneId === 'sfx') return (tl.segments || []).filter((s) => (s.audio || []).length > 0).length;
    if (laneId === 'bg') return (tl.segments || []).filter((s) => s.scene?.background).length;
    if (laneId === 'voice') return (tl.segments || []).filter((s) => { const si = soundInfo(s); return si.recorded || si.pending; }).length;
    if (laneId === 'cast') return (tl.segments || []).filter((s) => (s.scene?.sprites || []).some((sp) => (sp.alpha ?? 100) > 0)).length;
    if (laneId.startsWith('layer:')) {
      const key = laneId.slice(6);
      let n = 0;
      for (const seg of tl.segments || []) if (seg.frames && layerContent(seg.scene, key)) n++;
      return n;
    }
    return 0;
  }

  const quickJumpCtrl = MW.Features?.Timeline?.createQuickJump
    ? MW.Features.Timeline.createQuickJump({
        $: MW.$, esc, clamp,
        getScrollEl: () => scrollEl,
        getLanesEl: () => lanesEl,
        getGutterEl: () => gutterEl,
        buildHierarchy, nodeExpanded, expandedNodes,
        readLayerMode, writeLayerMode, isAuxLayerKey,
        TrackState, countItemsForLane, render,
        onAddCustomTrack: () => MW.Timeline.addCustomTrack?.(),
      })
    : { updateFoldHint() {}, open() { return false; }, close() {}, jumpToLane() { return false; }, flashLane() {}, dispose() {} };

  const clipEditorCtrl = MW.Features?.Timeline?.createClipEditor
    ? MW.Features.Timeline.createClipEditor({
        $: MW.$, esc, clamp, fmtTime, lineLabel,
        TRACK_LIMIT, TrackState,
        findSelectedClipEl, trimLine, moveLineStart, setLineTrack,
        onDeleteClip: (line) => { selectedClip = null; MW.deleteLine(line); },
      })
    : { open() { return false; }, close() {}, dispose() {} };

  const updateFoldHint = () => quickJumpCtrl.updateFoldHint();
  const openQuickJump = (query = '') => quickJumpCtrl.open(query);
  const quickJump = (target) => (typeof target === 'string' && target.trim() ? quickJumpCtrl.jumpToLane(target) : quickJumpCtrl.open(''));
  const openClipEditor = (lineNo, anchorEl = null) => clipEditorCtrl.open(lineNo, anchorEl);
  const toolRailCtrl = MW.Features?.Timeline?.createToolRail
    ? MW.Features.Timeline.createToolRail({
        $: MW.$, esc, icon,
        onSplitPlayhead: () => addEditAtPlayhead(false),
        onSplitAll: () => addEditAtPlayhead(true),
        onToggleSnap: () => { const btn = MW.$('#snapBtn'); if (btn) btn.click(); toolRailCtrl.sync(); },
        isSnapOn: () => !!MW.S.ui?.snap,
        onAddMarker: () => addMarkerAt(MW.S.time),
        onQuickJump: () => openQuickJump(),
        onFit: () => fit(),
        onFocusSeg: () => MW.$('#tlFocus')?.click(),
        onAddVideo: () => openAddVideo(),
        onAddTrack: () => MW.Timeline.addCustomTrack?.(),
        onOpenSequence: () => MW.$('#tlSequence')?.click(),
        onDuplicate: () => {
          const ln = Number(selectedClip?.line || MW.S.selection?.line || 0);
          if (ln > 0) MW.duplicateLine?.(ln);
          else MW.toast?.('请先选中一个片段', 'warn');
        },
        onDelete: () => deleteSelectedClip(),
        onPerfEdit: () => {
          const ln = Number(selectedClip?.line || MW.S.selection?.line || 0);
          if (ln > 0 && MW.Perf?.editLine) MW.Perf.editLine(ln);
          else MW.toast?.('请先选中一个片段', 'warn');
        },
        onUndo: () => MW.undo?.(),
        onRedo: () => MW.redo?.(),
        onTogglePlay: () => (MW.S.playing ? MW.pause?.() : MW.play?.()),
        isPlaying: () => !!MW.S.playing,
        onExport: () => MW.Dialogs?.openExport?.('video'),
      })
    : { init() {}, sync() {}, getTool: () => 'select', setTool() {}, openCustomizeMenu() {}, tools: () => [], dispose() {} };
  /* ---------------- 片段裁切/删除（已抽离至 features/timeline/clip-split.js） ---------------- */
  const clipSplitCtrl = MW.Features.Timeline.createClipSplit({
    TrackState, isVideoLine, replaceVideoInParam, selectedTimeSpan, clamp,
    getSelectedClip: () => selectedClip, setSelectedClip: (v) => { selectedClip = v; },
    setTimelineActive: (v) => { timelineActive = v; },
  });
  const { lineTimeSpan, splittableLinesAt, splitSpecForLine, applySplitSpecs, splitSelectedClip, deleteSelectedClip } = clipSplitCtrl;

  /** PR 的「添加编辑点」：选中片段在播放头下就切它，否则切播放头穿过的所有片段；forceAll 强制多轨全切。 */
  async function addEditAtPlayhead(forceAll = false) {
    if (!MW.S.tl) return MW.toast('时间轴还没准备好', 'warn');
    if (MW.S.playing) MW.pause();
    const cut = Math.round(MW.S.time);
    const candidates = splittableLinesAt(cut);
    if (!candidates.length) return MW.toast('播放头没有落在可裁切的片段中间', 'warn');
    let linesToSplit = candidates;
    if (!forceAll) {
      const sel = selectedClip ? Number(selectedClip.line) : 0;
      if (sel && candidates.includes(sel)) linesToSplit = [sel];
    }
    const specs = []; let locked = false;
    for (const line of linesToSplit) {
      const spec = splitSpecForLine(line, cut);
      if (!spec) continue;
      if (spec.locked) { locked = true; continue; }
      specs.push(spec);
    }
    if (!specs.length) return MW.toast(locked ? '轨道已锁定，无法裁切' : '播放头没有落在可裁切的片段中间', 'warn');
    await applySplitSpecs(specs, cut);
  }
  function tick() {
    if (!playheadEl) return;
    const S=MW.S,fps=S.tl?.fps||30,total=totalFrames();
    // 先读滚动窗口，再写播放头，避免写完样式立即要求浏览器重新排版。
    if(S.playing&&!manualPan&&S.mode==='pro')scrollToTime(false);
    const x=frameToX(S.time)+'px';if(playheadEl.style.left!==x)playheadEl.style.left=x;
    const label=(id,value)=>{const el=MW.$(id);if(el&&el.textContent!==value)el.textContent=value;};
    label('#timeCur',fmtTime(S.time,fps));label('#timeTotal',fmtTime(total,fps));label('#frameTag','帧 '+Math.round(S.time));
    const overview=MW.$('#tlOverview'),max=String(Math.max(1,total-1));
    if(overview.max!==max)overview.max=max;overview.value=S.time;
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
    scrollEl.scrollLeft=Math.max(0,frameToX(MW.S.time)-scrollEl.clientWidth*.38);refreshTicks?.();refreshWindow();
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
    for(const c of tl.cues)if(c.id?.startsWith('global.')&&(c.params.text||c.params.src||'').toLowerCase().includes(term))matches.push(c);
    for(const c of tl.sequences||[])for(const [name,,t] of c.markers)if(name.toLowerCase().includes(term))matches.push({start:c.start+t,line:c.firstLine});
    for(const m of markersOf()){
      const f=clamp(m.frame,0,maxMarkerFrame());
      if(m.name.toLowerCase().includes(term)||fmtTime(f,tl.fps).toLowerCase().includes(term)){
        const seg=MW.segAt?MW.segAt(f):null;
        matches.push({start:f,line:seg?seg.line:0,marker:m});
      }
    }
    for(const s of tl.segments){
      if(!s.frames||seen.has(s.line))continue;
      seen.add(s.line);
      const names=s.dialogue?.speakers?.map(p=>p.name).join(' ');
      const place=s.scene.bubbles.filter(b=>b.persistent).map(b=>b.text).join(' ');
      const label=[s.label,s.dialogue?.text,names,place,replayLabel(s.scene),soundInfo(s).pending?'待配音':''].join(' ');
      if(label.toLowerCase().includes(term))matches.push(s);
    }
    matches.sort((a,b)=>a.start-b.start);
    const hit=reverse?(matches.findLast(s=>s.start<MW.S.time)||matches.at(-1)):(matches.find(s=>s.start>MW.S.time)||matches[0]);
    if(!hit)return MW.toast('没有找到这段文字','warn');
    locate(hit.start);
    if(hit.line)MW.selectLine(hit.line,{seek:false});
    if(hit.marker)return MW.toast(`已跳到标记「${hit.marker.name}」· ${fmtTime(hit.start,tl.fps)}`,'ok',1400);
    MW.toast(`第 ${matches.indexOf(hit)+1} / ${matches.length} 处 · 行 ${hit.line}`,'ok',1200);
  }
  /* ---------------- 素材箱拖入（落点/插入点/行生成已抽离至 features/timeline/timeline-drop.js） ---------------- */
  const timelineDropCtrl = MW.Features.Timeline.createTimelineDrop({
    getDropHintEl: () => dropHintEl, getContentEl: () => contentEl, getLanesEl: () => lanesEl,
    frameToX, clamp, fmtTime, expandedNodes, render, TrackState,
    dropOnCustomTrack, dialogSegmentAtFrame, videoAssetPrefs,
  });
  const { clearDropHint, showDropHint, insertionPoint, startOffsetAt, insertDroppedScript, dropLibraryAsset } = timelineDropCtrl;

  /** 视频素材保存的超级键参数 → 剧本视频行参数（含边缘收缩/羽化）；未启用返回空对象。 */
  function videoKeyScriptParams(sk) {
    if (!sk || !sk.key || sk.key === 'none') return {};
    return {
      key: sk.key,
      keycolor: sk.keycolor || '#00b140',
      tolerance: String(sk.tolerance ?? 35),
      softness: String(sk.softness ?? 12),
      spill: String(sk.spill ?? 40),
      edge: String(sk.edge ?? 0),
      feather: String(sk.feather ?? 0),
    };
  }
  /** 从视频素材的保存设置里取静音/循环（找不到就按默认：换行循环=从头循环，静音）。 */
  function videoAssetPrefs(path, name) {
    let list = (MW.VideoLibrary?.videos?.() || []);
    const hit = list.find(v => v.path === path) || list.find(v => v.name === String(name || '').split(/[\/]/).pop());
    const sk = hit?.superkey || {};
    const loop = sk.loop === 'pingpong' || sk.loop === '2' ? '2' : sk.loop === 'none' || sk.loop === '0' ? '0' : (hit && hit.loop === 'none' ? '0' : '1');
    const mute = !!(hit && (hit.mute || sk.mute));
    return { mute, loop, volume: mute ? '0' : '0', keyParams: videoKeyScriptParams(sk) };
  }
  async function videoAssetPrefsAsync(path, name) {
    let list = (MW.VideoLibrary?.videos?.() || []);
    let hit = list.find(v => v.path === path) || list.find(v => v.name === String(name || '').split(/[\/]/).pop());
    if (!hit) {
      try { const r = await MW.api.perfVideos(); list = r.videos || []; hit = list.find(v => v.path === path) || list.find(v => v.name === String(name || '').split(/[\/]/).pop()); } catch (_) {}
    }
    const sk = hit?.superkey || {};
    const loopRaw = sk.loop !== undefined ? sk.loop : hit?.loop;
    const loop = loopRaw === 'pingpong' || loopRaw === '2' ? '2' : loopRaw === 'none' || loopRaw === '0' ? '0' : loopRaw === 'loop' || loopRaw === '1' ? '1' : '1';
    const mute = !!((hit && (hit.mute || sk.mute)) || sk.mute);
    return { mute, loop, keyParams: videoKeyScriptParams(sk) };
  }

  /** 把素材箱里的图片 / 视频 / 音频放到自定义轨道上。 */
  async function dropOnCustomTrack(pick, frame, trackN) {
    const LD = MW.LibraryDrop, fps = (MW.S.tl && MW.S.tl.fps) || 30;
    const kind = pick && pick.kind;
    if (!['video', 'bg', 'bgm', 'sfx'].includes(kind)) { MW.toast('自定义轨道支持放入图片、视频、音频', 'warn'); return false; }
    const { beforeLine, stmts } = insertionPoint(frame);
    const off = startOffsetAt(beforeLine, frame, stmts).offset;
    const hold = Math.max(1, Math.round(LD.defaultDurationFrames(fps)));
    try {
      let made;
      if (kind === 'video') {
        const asset = await videoAssetPrefsAsync(pick.path, pick.name);
        const params = { src: pick.path, in: '0', rate: '1', dur: String(hold), loop: asset.loop, volume: '0' };
        if (asset.mute) params.mute = '1';
        Object.assign(params, asset.keyParams || {});
        made = await MW.api.perfRender('video.bg', params);
      } else if (kind === 'bg') {
        const nm = String(pick.name || '').trim();
        if (!nm || /^(?:black|white|empty|none|transparent)$/i.test(nm)) { MW.toast('请选择一张图片素材', 'warn'); return false; }
        made = await MW.api.perfRender('layer.image', { src: nm, dur: String(hold), x: '960', y: '540', scale: '1', alpha: '100' });
      } else {
        made = await MW.api.perfRender('layer.audio', { src: pick.name, dur: String(hold), volume: '100', loop: '0' });
      }
      if (!made || !made.line) throw new Error('没有生成素材行');
      const atLine = `<at>:time=(${off},${off + hold}),track=${trackN}`;
      await insertDroppedScript([atLine, made.line], beforeLine, { label: '拖入' + (LD.assetLabel ? LD.assetLabel(pick) : '素材'), duration: hold });
      expandedNodes.set('root', true);
      MW.seekFrame(frame, { select: false });
      MW.toast(`已放到自定义轨道 · ${(hold / fps).toFixed(1)} 秒`, 'ok');
      return true;
    } catch (e) {
      MW.toast(e.message || '放到自定义轨道失败', 'warn');
      return false;
    }
  }

  function bind() {
    lanesEl.addEventListener('click',e=>{const b=e.target.closest('[data-global-line]');if(!b)return;if(suppressClipClick){suppressClipClick=false;return;}MW.Sequences.globalEditor(+b.dataset.globalLine);});
    MW.$('#tlFilter').onchange=render;
    const layerModeSel=MW.$('#tlLayerMode');
    if(layerModeSel)layerModeSel.onchange=()=>{
      const v=layerModeSel.value||'all';
      if(v.startsWith('focus:'))writeLayerMode('focus',v.slice(6));
      else if(v==='hide')writeLayerMode('hide','');
      else writeLayerMode('all','');
      render();
    };
    MW.$('#tlSequence').onclick=()=>MW.Sequences.open();
    MW.$('#tlSequenceScope').onclick=()=>{if(sequenceScope==='all'){sequenceScope=null;render();}else enterSequence(0);};
    lanesEl.addEventListener('click',e=>{const b=e.target.closest('[data-sequence]');if(!b)return;if(suppressClipClick){suppressClipClick=false;return;}enterSequence(+b.dataset.sequence);});
    // 层级父行：点击右侧分组行/根行空白处展开或收起（片段本身不触发）
    lanesEl.addEventListener('click',(e)=>{
      const g=e.target.closest('[data-group-toggle]');
      if(!g||e.target.closest('.clip')||e.target.closest('[data-global-line]')||e.target.closest('[data-sequence]'))return;
      toggleExpand(g.dataset.groupToggle);
    });
    lanesEl.addEventListener('keydown',(e)=>{
      if(e.key!=='Enter'&&e.key!==' ')return;
      const g=e.target.closest('.tl-group-row[data-group-toggle]');
      if(!g)return;
      e.preventDefault();e.stopPropagation();
      toggleExpand(g.dataset.groupToggle);
    });
    // 素材箱 → 时间轴拖入
    const onAssetDragOver = (e) => {
      const LD = MW.LibraryDrop;
      if (!LD || !LD.isAssetDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      const rect = contentEl.getBoundingClientRect();
      const frame = clamp(Math.round(xToFrame(e.clientX - rect.left)), 0, Math.max(0, totalFrames()));
      const laneEl = e.target.closest && e.target.closest('.tl-lane[data-lane]');
      showDropHint(frame, laneEl ? laneEl.dataset.lane : '');
    };
    const onAssetDrop = (e) => {
      const LD = MW.LibraryDrop;
      if (!LD || !LD.isAssetDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      const pick = LD.readAssetDrag(e);
      const rect = contentEl.getBoundingClientRect();
      const frame = clamp(Math.round(xToFrame(e.clientX - rect.left)), 0, Math.max(0, totalFrames()));
      const laneEl = e.target.closest && e.target.closest('.tl-lane[data-lane]');
      const lane = laneEl ? laneEl.dataset.lane : '';
      clearDropHint();
      if (!pick) return;
      MW.pause();
      dropLibraryAsset(pick, frame, lane).catch((err) => MW.toast(err.message || '拖入素材失败', 'warn'));
    };
    scrollEl.addEventListener('dragover', onAssetDragOver);
    scrollEl.addEventListener('dragenter', onAssetDragOver);
    scrollEl.addEventListener('dragleave', (e) => { if (!scrollEl.contains(e.relatedTarget)) clearDropHint(); });
    scrollEl.addEventListener('drop', onAssetDrop);
    MW.$('#tlJump').onkeydown=e=>{e.stopPropagation();if(e.isComposing||e.keyCode===229)return;if(e.key==='Escape'){e.preventDefault();e.target.blur();return;}if(e.key==='Enter')jump(e.target.value.trim(),e.shiftKey);};
    MW.$('#tlMarkBtn').onclick=()=>addMarkerAt(MW.S.time);
    MW.$('#tlFocus').onclick=()=>{const st=MW.stmtOfLine(MW.S.selection.line);if(!st?.frames)return MW.toast('请先选一段有时长的内容','warn');setZoom(scrollEl.clientWidth*.76*MW.S.tl.fps/st.frames);locate(st.start);scrollEl.scrollLeft=Math.max(0,frameToX(st.start)-scrollEl.clientWidth*.1);};
    bindMap();
    let pan=null;
    scrollEl.addEventListener('pointerdown',e=>{
      if(e.button!==1)return;
      e.preventDefault();e.stopPropagation();
      try{scrollEl.setPointerCapture(e.pointerId);}catch(err){}
      pan={x:e.clientX,y:e.clientY,l:scrollEl.scrollLeft,t:scrollEl.scrollTop};
      scrollEl.classList.add('is-panning');
    },true);
    scrollEl.addEventListener('pointermove',e=>{
      if(!pan)return;
      e.preventDefault();
      scrollEl.scrollLeft=pan.l+pan.x-e.clientX;
      scrollEl.scrollTop=pan.t+pan.y-e.clientY;
    });
    const endPan=()=>{if(!pan)return;pan=null;scrollEl.classList.remove('is-panning');};
    scrollEl.addEventListener('pointerup',endPan);
    scrollEl.addEventListener('pointercancel',endPan);
    scrollEl.addEventListener('lostpointercapture',endPan);
    rulerEl.addEventListener('pointercancel',()=>{dragging=null;});
    rulerEl.addEventListener('lostpointercapture',()=>{if(dragging?.kind==='seek')dragging=null;});
    gutterEl.addEventListener('wheel',e=>{if(scrollEl.scrollHeight>scrollEl.clientHeight){e.preventDefault();scrollEl.scrollTop+=e.deltaY}},{passive:false});
    // 标尺：点击/拖动定位
    rulerEl.addEventListener('pointerdown', (e) => {
      if (e.button!==0) return;
      if (e.target.closest('.tl-mark')) return; // 标记单独处理单击/双击/右键，不拖动播放头
      // ruler 是 sticky，left 已在 content 内；改用 content 坐标
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      const frame = clamp(xToFrame(cx), 0, Math.max(0, totalFrames() - 1));
      MW.pause();
      MW.seekFrame(frame);
      dragging = { kind: 'seek' };
      rulerEl.setPointerCapture(e.pointerId);
    });
    rulerEl.addEventListener('click', (e) => {
      const mark = e.target.closest('.tl-mark');
      if (!mark) return;
      e.preventDefault(); e.stopPropagation();
      jumpToMarker(mark.dataset.markerId);
    });
    rulerEl.addEventListener('dblclick', (e) => {
      const mark = e.target.closest('.tl-mark');
      if (mark) {
        e.preventDefault(); e.stopPropagation();
        editMarker(mark.dataset.markerId);
        return;
      }
      if (!MW.S.doc || !totalFrames()) return;
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      const frame = clamp(xToFrame(cx), 0, maxMarkerFrame());
      e.preventDefault();
      addMarkerAt(frame);
    });
    rulerEl.addEventListener('contextmenu', (e) => {
      const mark = e.target.closest('.tl-mark');
      if (!mark) return;
      e.preventDefault(); e.stopPropagation();
      const m = markerById(mark.dataset.markerId);
      if (!m) return;
      MW.showContext(e.clientX, e.clientY, [
        { label: '跳到这个标记', icon: 'crosshair', action: () => jumpToMarker(m.id) },
        { label: '编辑标记…', icon: 'pencil-line', action: () => editMarker(m.id) },
        { sep: true },
        { label: '删除标记', icon: 'trash', danger: true, action: () => removeMarker(m.id) },
      ]);
    });
    rulerEl.addEventListener('pointermove', (e) => {
      if (!dragging || dragging.kind !== 'seek') return;
      const cx = e.clientX - contentEl.getBoundingClientRect().left;
      MW.seekFrame(xToFrame(cx));
    });
    rulerEl.addEventListener('pointerup', () => { dragging = null; });

    // 轨道头：小眼睛（停用）/ 锁 / 图层聚焦
    if (gutterEl) gutterEl.addEventListener('click', (e) => {
      const layerBadge = e.target.closest('[data-trk-layer-menu]');
      if (layerBadge) {
        e.preventDefault(); e.stopPropagation();
        const n = Number(layerBadge.dataset.trkLayerMenu);
        const cur = TrackState.get(n);
        const r = layerBadge.getBoundingClientRect();
        MW.showContext(r.left, r.bottom, CUSTOM_LAYERS.map(([val, label]) => ({
          label: (cur.layer === val ? '✓ ' : '') + label,
          action: () => TrackState.setMeta(n, { layer: val }),
        })));
        return;
      }
      const focusBtn = e.target.closest('.layer-focus');
      if (focusBtn) {
        e.preventDefault(); e.stopPropagation();
        toggleLayerFocus(focusBtn.dataset.layerFocus);
        return;
      }
      // 父标签（根/分组）：点击展开或收起；全轨道模式下保持全展开
      const toggleLabel = e.target.closest('.lane-label[data-group-toggle]');
      if (toggleLabel && !e.target.closest('.trk-ctl, .layer-ctl')) {
        e.preventDefault(); e.stopPropagation();
        toggleExpand(toggleLabel.dataset.groupToggle);
        return;
      }
      const layerLabel = e.target.closest('.lane-label[data-layer-key]');
      if (layerLabel && !e.target.closest('.trk-ctl, .layer-ctl') && layerLabel.dataset.layerKey) {
        e.preventDefault(); e.stopPropagation();
        toggleLayerFocus(layerLabel.dataset.layerKey);
        return;
      }
      const btn = e.target.closest('.trk-eye, .trk-lock');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
      const n = Number(btn.dataset.trk), act = btn.dataset.act;
      if (!n) return;
      const cur = TrackState.get(n);
      TrackState.set(n, act, !cur[act]);
      MW.toast(`轨道 ${n} 已${!cur[act] ? (act === 'mute' ? '停用' : '锁定') : (act === 'mute' ? '恢复' : '解锁')}`, 'ok', 1400);
    });
    if (gutterEl) gutterEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const label = e.target.closest('.lane-label[data-group-toggle]');
      if (!label) return;
      e.preventDefault(); e.stopPropagation();
      toggleExpand(label.dataset.groupToggle);
    });

    // 点击 clip / 右侧把手裁剪 / 专业模式拖动
    lanesEl.addEventListener('pointerdown', (e) => {
      const clip = e.target.closest('.clip');
      suppressClipClick=false;
      if (clip && clip.hasAttribute('data-global-line')) {
        if(e.button!==0)return;
        e.preventDefault();
        if (MW.S.playing) MW.pause();
        try { clip.setPointerCapture(e.pointerId); } catch (err) {}
        const line=+clip.dataset.globalLine;
        dragging={kind:'global',line,clip,startX:e.clientX,startY:e.clientY,moved:false,
          origStart:+clip.dataset.globalStart||0,origLeftPx:parseFloat(clip.style.left)||0,newStart:null};
        return;
      }
      if (clip && clip.hasAttribute('data-sequence')) {
        if(e.button!==0)return;
        e.preventDefault();
        if (MW.S.playing) MW.pause();
        try { clip.setPointerCapture(e.pointerId); } catch (err) {}
        dragging={kind:'sequence',line:+clip.dataset.sequence,clip,startX:e.clientX,startY:e.clientY,moved:false,
          origStart:+clip.dataset.seqStart||0,origTrack:+clip.dataset.seqTrack||0,origLeftPx:parseFloat(clip.style.left)||0,
          newStart:null,newTrack:+clip.dataset.seqTrack||0};
        return;
      }
      if (!clip) return;
      const line = Number(clip.dataset.line);
      if (!line) return;
      e.preventDefault();
      if (toolRailCtrl.getTool() === 'razor' && e.button === 0) {
        const rawCut = xToFrame(e.clientX - contentEl.getBoundingClientRect().left);
        const cutFrame = (e.ctrlKey || e.metaKey) ? rawCut : snapFrames(rawCut);
        hideSnapLine();
        if (MW.S.playing) MW.pause();
        const spec = splitSpecForLine(line, cutFrame);
        if (!spec) { MW.toast('请点击可裁切片段的中间位置', 'warn', 1600); return; }
        if (spec.locked) { MW.toast('轨道已锁定，无法裁切', 'warn', 1600); return; }
        selectedClip = { line, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
        timelineActive = true;
        applySplitSpecs([spec], cutFrame);
        return;
      }
      // 点时间轴片段时把键盘焦点从剧本输入框/旧弹窗按钮上拿走，Ctrl+K 和 Delete 才会作用在片段上。
      if (document.activeElement && document.activeElement !== document.body) {
        try { document.activeElement.blur(); } catch (err) {}
      }
      timelineActive = true;
      selectedClip = { line, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
      if (MW.S.playing) MW.pause();
      const clipTrack = clip.dataset.track != null ? Number(clip.dataset.track) : null;
      const locked = clipTrack != null && TrackState.isLocked(clipTrack);
      const video=MW.S.tl.cues.find(c=>c.kind==='video' && c.line===line);
      if (video) MW.S.ui.inspTab='content';
      if(MW.S.tl.cues[clip.dataset.cue]?.id==='line.fade'){
        MW.S.ui.inspTab='fx';MW.S.ui.opacityLine=line;
      }
      // 对标 Premiere：点选片段只选中，不把播放头拉回片段头；播放头由标尺/跳转控制，Ctrl+K 才能按预期位置切。
      MW.selectLine(line, {seek:false});
      if (locked) {
        MW.toast(`轨道 ${clipTrack} 已锁定，先点轨道头的锁解开`, 'warn', 1600);
        return;
      }
      const laneId = clip.closest('.tl-lane')?.dataset.lane || '';
      const trim = laneId === 'sfx' ? null : e.target.closest('.trim');
      const sfxToken = laneId === 'sfx' && clip.dataset.sfx != null ? Number(clip.dataset.sfx) : null;
      const sfxDrag = !trim && sfxToken != null && Number.isFinite(sfxToken);
      if(!trim && (laneId==='chapter'||laneId==='clue'||(laneId==='sfx'&&!sfxDrag))){
        MW.seekFrame(xToFrame(e.clientX-contentEl.getBoundingClientRect().left));return;
      }
      const dragLine=Number(clip.dataset.dragLine||line)||line;
      const rect = clip.getBoundingClientRect();
      const cue = clip.dataset.cue != null ? (MW.S.tl.cues || [])[Number(clip.dataset.cue)] : null;
      const origLeftPx = parseFloat(clip.style.left) || 0;
      const origWidthPx = parseFloat(clip.style.width) || rect.width;
      const origStart = Math.max(0, Math.round(origLeftPx / pxPerFrame()));
      const origFrames = Math.max(1, Math.round(origWidthPx / pxPerFrame()));
      dragging = {
        kind: trim ? 'trim' : (sfxDrag ? 'sfx' : 'clip'), line, dragLine, clip, startX: e.clientX, startY: e.clientY,
        startLeft: rect.left, startW: rect.width, moved: false,
        trimSide: trim ? ((trim.dataset.trim === 'left' || trim.classList.contains('trim-l')) ? 'left' : 'right') : null,
        origLeftPx, origWidthPx, origStart, origFrames,
        track: clip.dataset.track != null ? Number(clip.dataset.track) : null,
        cue, trackNew: null, vertical: false, frameNew: null, copy: !!e.altKey,
        sfxToken, sfxDelay: Number(clip.dataset.sfxDelay) || 0, sfxBase: Number(clip.dataset.sfxBase) || 0,
        sfxTargetLine: line, sfxNewDelay: null, sfxTargetFrame: null,
      };
      clip.setPointerCapture(e.pointerId);
    });
    lanesEl.addEventListener('pointermove', (e) => {
      if (!dragging) {
        if (toolRailCtrl.getTool() === 'razor') {
          const hoverClip = e.target.closest?.('.clip');
          if (hoverClip) {
            const cr = hoverClip.getBoundingClientRect();
            let lineEl = window.__tlRazorLine;
            if (!lineEl) {
              lineEl = document.createElement('div');
              lineEl.className = 'tl-razor-line';
              document.body.appendChild(lineEl);
              window.__tlRazorLine = lineEl;
            }
            lineEl.style.left = Math.round(e.clientX) + 'px';
            lineEl.style.top = Math.round(cr.top) + 'px';
            lineEl.style.height = Math.round(cr.height) + 'px';
          } else if (window.__tlRazorLine) {
            window.__tlRazorLine.remove();
            window.__tlRazorLine = null;
          }
        } else if (window.__tlRazorLine) {
          window.__tlRazorLine.remove();
          window.__tlRazorLine = null;
        }
        return;
      }
      const dx = e.clientX - dragging.startX, dy = e.clientY - dragging.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragging.moved = true;
      if (!dragging.moved) return;
      if (e.altKey) dragging.copy = true;
      if (dragging.kind === 'sequence') {
        const ppf=pxPerFrame();
        const rawStart=Math.max(0,Math.round(dragging.origStart+dx/ppf));
        const bypassSnap=e.ctrlKey||e.metaKey;
        const newStart=Math.max(0,bypassSnap?rawStart:snapFrames(rawStart));
        const over=document.elementsFromPoint(e.clientX,e.clientY).map(el=>el.closest&&el.closest('.tl-lane')).find(Boolean);
        const laneId=over?.dataset?.lane||'';
        const newTrack=laneId.startsWith('seq:')?Number(laneId.slice(4)):dragging.origTrack;
        dragging.newStart=newStart;dragging.newTrack=newTrack;
        const vx=(newStart-dragging.origStart)*ppf,vy=newTrack!==dragging.origTrack?dy:0;
        dragging.clip.style.transform=`translate(${vx}px,${vy}px)`;
        showTip(dragging.clip,`作品起点 ${newStart} 帧 · 轨道 ${newTrack}`);
        return;
      }
      if (dragging.kind === 'global') {
        const ppf=pxPerFrame();
        const rawStart=Math.max(0,Math.round(dragging.origStart+dx/ppf));
        const newStart=Math.max(0,(e.ctrlKey||e.metaKey)?rawStart:snapFrames(rawStart));
        dragging.newStart=newStart;
        dragging.clip.style.transform=`translateX(${(newStart-dragging.origStart)*ppf}px)`;
        showTip(dragging.clip,`全局片段起点 ${newStart} 帧`);
        return;
      }
      if (dragging.kind === 'trim') {
        const ppf = pxPerFrame();
        const bypassSnap = e.ctrlKey || e.metaKey;
        if (dragging.trimSide === 'left') {
          const endF = Math.round((dragging.origLeftPx + dragging.startW) / ppf);
          const rawStart = Math.max(0, Math.round((dragging.origLeftPx + dx) / ppf));
          const snapped = clamp(bypassSnap ? rawStart : snapFrames(rawStart), 0, Math.max(0, endF - 1));
          const newLeft = snapped * ppf;
          const newW = Math.max(8, (dragging.origLeftPx + dragging.startW) - newLeft);
          dragging.clip.style.left = newLeft + 'px';
          dragging.clip.style.width = newW + 'px';
          dragging.frames = Math.max(1, endF - snapped);
          dragging.trimStart = snapped;
          showTip(dragging.clip, '起点 ' + fmtDurationFrames(snapped) + ' · ' + fmtDurationFrames(dragging.frames));
        } else {
          const rawEnd = Math.max(dragging.origStart + 1, Math.round((dragging.origLeftPx + Math.max(8, dragging.startW + dx)) / ppf));
          const snappedEnd = Math.max(dragging.origStart + 1, bypassSnap ? rawEnd : snapFrames(rawEnd));
          const w = Math.max(8, (snappedEnd - dragging.origStart) * ppf);
          dragging.clip.style.width = w + 'px';
          dragging.frames = Math.max(1, snappedEnd - dragging.origStart);
          showTip(dragging.clip, fmtDurationFrames(dragging.frames));
        }
        return;
      }
      if (dragging.kind === 'sfx') {
        dragging.vertical = false;
        const ppf = pxPerFrame();
        const origAbs = dragging.sfxBase + dragging.sfxDelay;
        const rawAbs = Math.max(0, Math.round((dragging.origLeftPx + dx) / ppf));
        const targetAbs = Math.max(0, (e.ctrlKey||e.metaKey) ? rawAbs : snapFrames(rawAbs));
        const seg = dialogSegmentAtFrame(targetAbs);
        let targetLine = dragging.line, newDelay = dragging.sfxDelay, placed = targetAbs;
        if (seg) {
          targetLine = seg.line;
          const base = seg.stmtStart ?? seg.start;
          const st = MW.stmtOfLine(seg.line);
          const maxDelay = Math.max(0, (st?.frames ?? seg.frames ?? 1) - 1);
          newDelay = clamp(targetAbs - base, 0, maxDelay);
          placed = base + newDelay;
        }
        dragging.sfxTargetLine = targetLine;
        dragging.sfxNewDelay = newDelay;
        dragging.sfxTargetFrame = placed;
        dragging.clip.style.transform = `translateX(${(placed - origAbs) * ppf}px)`;
        const where = targetLine !== dragging.line ? ` · 第 ${targetLine} 句` : '';
        showTip(dragging.clip, `音效 ${fmtTime(placed, MW.S.tl.fps)}${where} · 延迟 ${newDelay}f`);
        return;
      }
      if (dragging.kind !== 'clip' || (dragging.cue && !['video', 'image', 'audio'].includes(dragging.cue.kind))) return;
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
      const start = (MW.stmtOfLine(dragging.dragLine || dragging.line) || {}).start || 0;
      const target = start + xToFrame(dx);
      const delta = ((e.ctrlKey||e.metaKey) ? target : snapFrames(target)) - start;
      showTip(dragging.clip, (dragging.copy ? '复制 ' : '') + (delta >= 0 ? '+' : '') + delta + 'f');
      dragging.frameNew = delta;
    });
    const cancelTimelineDrag = () => {
      if (!dragging) return;
      if (dragging.clip) {
        dragging.clip.style.transform = '';
        if (dragging.kind === 'trim') {
          dragging.clip.style.left = dragging.origLeftPx + 'px';
          dragging.clip.style.width = dragging.origWidthPx + 'px';
        }
      }
      dragging = null; hideTip(); hideSnapLine(); lanesEl._content = null; render();
    };
    lanesEl.addEventListener('pointercancel', cancelTimelineDrag);
    lanesEl.addEventListener('lostpointercapture', cancelTimelineDrag);
    lanesEl.addEventListener('pointerleave', () => {
      if (window.__tlRazorLine) { window.__tlRazorLine.remove(); window.__tlRazorLine = null; }
    });
    lanesEl.addEventListener('pointerup', async (e) => {
      if (!dragging) return;
      const d = dragging; dragging = null;
      hideTip();
      hideSnapLine();
      if (!d.moved) {
        if (d.kind === 'sfx') MW.seekFrame(xToFrame(e.clientX - contentEl.getBoundingClientRect().left));
        return;
      }
      if (d.kind === 'sequence') {
        d.clip.style.transform='';
        try {
          const raw=MW.getLine(d.line)||'';
          const m=raw.match(/^(\s*#\s*mw-sequence:)(.*)$/);
          if(!m)throw Error('序列头已变化，请重开总剪辑台');
          const spec=JSON.parse(m[2]);
          const newStart=d.newStart!=null?d.newStart:d.origStart;
          const newTrack=d.newTrack!=null?d.newTrack:d.origTrack;
          if(newStart===d.origStart&&newTrack===d.origTrack){render();return;}
          spec.start=newStart;spec.track=newTrack;
          suppressClipClick=true;
          await MW.replaceLine(d.line,m[1]+JSON.stringify(spec),'移动序列');
          MW.toast(`序列「${spec.name}」移到作品 ${newStart} 帧 · 轨道 ${newTrack}`,'ok',1800);
          render();return;
        } catch (err) {
          suppressClipClick=true;
          MW.toast('移动序列失败：'+(err?.message||err),'warn');
          render();return;
        }
      }
      if (d.kind === 'global') {
        d.clip.style.transform='';
        try {
          const raw=MW.getLine(d.line)||'';
          const m=raw.match(/^(\s*#\s*mw-global:)(.*)$/);
          if(!m)throw Error('全局片段头已变化，请重开总剪辑台');
          const entry=JSON.parse(m[2]);
          const newStart=d.newStart!=null?d.newStart:d.origStart;
          if(newStart===d.origStart){render();return;}
          entry.start=newStart;
          suppressClipClick=true;
          await MW.replaceLine(d.line,m[1]+JSON.stringify(entry),'移动全局片段');
          MW.toast(`全局片段移到作品 ${newStart} 帧`,'ok',1800);
          render();return;
        } catch (err) {
          suppressClipClick=true;
          MW.toast('移动全局片段失败：'+(err?.message||err),'warn');
          render();return;
        }
      }
      lanesEl._content=null;d.clip.style.transform='';
      if (d.kind === 'sfx') {
        try {
          const targetLine = d.sfxTargetLine || d.line;
          const newDelay = d.sfxNewDelay != null ? d.sfxNewDelay : d.sfxDelay;
          if (targetLine === d.line && newDelay === d.sfxDelay) { render(); return; }
          const rawOld = MW.getLine(d.line) || '';
          const boxes = soundBoxes(rawOld);
          const box = boxes[d.sfxToken];
          if (!box) { render(); return; }
          if (targetLine === d.line) {
            const next = updateSoundBoxDelay(rawOld, d.sfxToken, newDelay);
            if (next !== rawOld) await MW.replaceLine(d.line, next, '调整音效时间');
            selectedClip = { line: d.line, lane: 'sfx', cue: null };
            MW.toast(newDelay ? `音效延后 ${newDelay} 帧` : '音效回到本句开头', 'ok', 1500);
            render();
            return;
          }
          const rawTarget = MW.getLine(targetLine) || '';
          const nextTarget = appendSoundBox(rawTarget, box.nameRaw, newDelay);
          if (!nextTarget) { render(); MW.toast('目标位置不是台词，无法放置音效', 'warn'); return; }
          const nextOld = removeSoundBox(rawOld, d.sfxToken);
          await MW.mutateScript((arr) => {
            if (targetLine > d.line) { arr[targetLine - 1] = nextTarget; arr[d.line - 1] = nextOld; }
            else { arr[d.line - 1] = nextOld; arr[targetLine - 1] = nextTarget; }
          }, '移动音效时间', { select: targetLine, afterApply: () => { selectedClip = { line: targetLine, lane: 'sfx', cue: null }; } });
          MW.toast(`已把音效移到第 ${targetLine} 句${newDelay ? '（延迟 ' + newDelay + ' 帧）' : ''}`, 'ok', 1700);
          render();
        } catch (err) {
          MW.toast('调整音效时间失败：' + (err?.message || err), 'warn');
          render();
        }
        return;
      }
      const targetLine=d.dragLine||d.line;
      if (d.kind === 'trim') {
        const frames = d.frames || Math.round(xToFrame(d.clip.style.width));
        if (d.trimSide === 'left') {
          trimClipLeft(targetLine, d.trimStart != null ? d.trimStart : d.origStart, frames);
          MW.toast(`片段起点/时长改为 ${(frames / (MW.S.tl.fps || 30)).toFixed(2)} 秒`);
        } else {
          trimLine(targetLine,frames);
          MW.toast(`片段时长改为 ${(frames / (MW.S.tl.fps || 30)).toFixed(2)} 秒`);
        }
        return;
      }
      if (d.vertical && d.trackNew!=null && TrackState.isLocked(d.trackNew)) {render();return MW.toast('目标轨道已锁定','warn');}
      // PR 的 Alt 拖拽：原片段保留，在目标位置复制一份新片段；普通拖拽仍是移动。
      if (d.copy || e.altKey) {
        if (d.vertical && d.trackNew == null) { render(); return; }
        try {
          await duplicateClipLineAt(targetLine, {
            delta: d.vertical ? 0 : (d.frameNew || 0),
            track: d.vertical ? d.trackNew : null,
          });
          const parts = [];
          if (d.vertical && d.trackNew != null) parts.push('轨道 ' + (d.trackNew || '主线'));
          if (!d.vertical && d.frameNew) parts.push((d.frameNew > 0 ? '+' : '') + d.frameNew + ' 帧');
          MW.toast('已复制片段' + (parts.length ? ' · ' + parts.join(' · ') : '') + ' · 原片段保留', 'ok');
        } catch (err) { MW.toast('复制片段失败：' + (err?.message || err), 'warn'); }
        return;
      }
      if (d.vertical && d.trackNew != null && d.trackNew !== d.track && !TrackState.isLocked(d.trackNew)) { setLineTrack(targetLine, d.trackNew); return; }
      if (!d.vertical && d.frameNew) { moveLineStart(targetLine, d.frameNew); return; }
      render();
    });

    lanesEl.addEventListener('dblclick', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip || clip.hasAttribute('data-sequence') || clip.hasAttribute('data-global-line')) return;
      const line = Number(clip.dataset.dragLine || clip.dataset.line);
      if (!line) return;
      e.preventDefault(); e.stopPropagation();
      selectedClip = { line, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
      MW.selectLine(line, { seek: false });
      openClipEditor(line, clip);
    });

    lanesEl.addEventListener('contextmenu', (e) => {
      const clip = e.target.closest('.clip');
      if (!clip) return;
      e.preventDefault();
      if(clip.hasAttribute('data-sequence')||clip.hasAttribute('data-global-line')){
        const line=Number(clip.dataset.sequence||clip.dataset.globalLine);
        if(line&&MW.getLine(line))MW.selectLine(line,{seek:true});
        MW.showContext(e.clientX,e.clientY,[
          line?{label:'定位剧本位置',icon:'crosshair',action:()=>{if(line){MW.selectLine(line,{seek:true});MW.locateScriptLine?.(line);}}}:null,
          clip.hasAttribute('data-sequence')
            ?{label:'进入序列细调',icon:'settings',action:()=>enterSequence(+clip.dataset.sequence)}
            :{label:'编辑全局片段',icon:'settings',action:()=>MW.Sequences.globalEditor(+clip.dataset.globalLine)},
          {label:'总剪辑台',icon:'film',action:()=>MW.Sequences.open()},
        ].filter(Boolean));
        return;
      }
      const line = Number(clip.dataset.line);
      const locateLine = Number(clip.dataset.dragLine || line) || line;
      timelineActive = true;
      selectedClip = { line: locateLine, lane: clip.closest('.tl-lane')?.dataset.lane || '', cue: clip.dataset.cue ?? null };
      MW.selectLine(locateLine, { seek: true });
      const x = e.clientX, y = e.clientY;
      const track = clip.dataset.track != null ? Number(clip.dataset.track) : null;
      const locked = track != null && TrackState.isLocked(track);
      const rawLine = MW.getLine(line) || '';
      const isVideo = isVideoLine(rawLine);
      const pick = MW.S.ui && MW.S.ui.libPick;
      const clipLane = selectedClip ? selectedClip.lane : '';
      const replaceable = pick && MW.canReplaceTimelineClip ? MW.canReplaceTimelineClip(line, pick, clipLane) : false;
      if (locked) {
        MW.showContext(x, y, [
          { label: `轨道 ${track} 已锁定`, icon: 'lock', action: () => {} },
          { label: '解开这轨的锁', icon: 'unlock', action: () => TrackState.set(track, 'lock', false) },
        ]);
        return;
      }
      const replaceLabel = pick
        ? (replaceable ? `从素材箱中替换（${pick.name || pick.path || ''}）` : '从素材箱中替换（素材类型不匹配）')
        : '从素材箱中替换（先在素材箱选中素材）';
      MW.showContext(x, y, [
        line > 0 ? { label: '快捷编辑片段…', icon: 'pencil-line', kbd: '双击', action: () => openClipEditor(line, clip) } : null,
        { label: replaceLabel, icon: 'swap', disabled: !replaceable, action: () => replaceable && replaceTimelineClipFromLibrary(line, pick, clipLane) },
        isVideo ? { label: '超级键 · 抠像与循环播放', icon: 'film', action: () => MW.Dialogs.openSuperKey?.(line) } : null,
        line > 0 ? { label: '定位剧本位置', icon: 'crosshair', action: () => { MW.selectLine(line, { seek: true }); MW.locateScriptLine?.(line); } } : null,
        { label: '在检查器里细调', icon: 'settings', action: () => { MW.S.ui.inspTab = 'content'; MW.emit('insp-tab'); } },
        { label: '在播放头裁切（Ctrl+K）', icon: 'scissors', action: () => splitSelectedClip() },
        track != null && track > 0 ? { label: '自动排轨（不指定轨道）', icon: 'arrow-up', action: () => setLineTrack(line, 0) } : null,
        track != null ? { label: '换到下一条轨道', icon: 'arrow-down', action: () => setLineTrack(line, (track || 0) + 1) } : null,
        { label: '进入演出台编辑', icon: 'wand', action: () => MW.Composer && MW.Composer.editTimeline && MW.Composer.editTimeline(line) },
        { label: '复制这一句', icon: 'copy', action: () => MW.duplicateLine(line) },
        { sep: true },
        { label: '删除选中片段（Delete）', icon: 'trash', danger: true, action: () => deleteSelectedClip() },
        { label: '删除这一句', icon: 'trash', danger: true, action: () => { selectedClip = null; MW.deleteLine(line); } },
      ].filter(Boolean));
    });

    // 缩放（对数映射：让 0.001–10 px/s 长剧集区间拥有精细控制）
    MW.$('#tlZoom').value = String(zoomToSlider(zoom));
    updateZoomLabel();
    MW.$('#tlZoom').addEventListener('keydown',e=>{
      if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();setZoom(zoom*(['ArrowRight','ArrowUp'].includes(e.key)?1.25:.8));
    });
    MW.$('#tlZoom').addEventListener('input', (e) => setZoom(sliderToZoom(e.target.value)));
    MW.$('#tlZoomIn').onclick = () => setZoom(zoom * 1.25);
    MW.$('#tlZoomOut').onclick = () => setZoom(zoom / 1.25);
    MW.$('#tlFit').onclick = fit;
    gutterEl.title='右键添加轨道';
    gutterEl.oncontextmenu=e=>{
      e.preventDefault();e.stopPropagation();
      const lbl = e.target.closest('.lane-label[data-custom-track]');
      if (lbl) {
        const n = Number(lbl.dataset.customTrack);
        const cur = TrackState.get(n);
        MW.showContext(e.clientX,e.clientY,[
          { label: '重命名自定义轨道', icon: 'pencil-line', action: async () => {
            const typed = await MW.native.prompt('自定义轨道名称', cur.name || ('自定义轨道 ' + n), '重命名自定义轨道');
            if (typed == null) return;
            const name = String(typed).trim();
            if (name) await TrackState.setMeta(n, { name });
          } },
          ...CUSTOM_LAYERS.map(([val, label]) => ({ label: (cur.layer === val ? '✓ ' : '') + '放到：' + label, action: () => TrackState.setMeta(n, { layer: val }) })),
          { sep: true },
          { label: '删除自定义轨道', icon: 'trash', danger: true, action: async () => {
            if (!await MW.native.confirm(`删除自定义轨道「${cur.name || n}」？\n轨道上的片段会一起删除。`, '删除自定义轨道')) return;
            await TrackState.removeCustom(n);
          } },
        ]);
        return;
      }
      MW.showContext(e.clientX,e.clientY,[
        { label: '添加轨道', icon: 'plus', action: addTrack },
        { label: '添加自定义轨道（图片 / 视频 / 音频）', icon: 'layers', action: addCustomTrack },
      ]);
    };
    async function addCustomTrack(){
      if (!MW.S.doc) return;
      const typed = await MW.native.prompt('自定义轨道名称（可放图片、视频、音频）', '自定义轨道', '添加自定义轨道');
      if (typed == null) return;
      const name = String(typed).trim() || '自定义轨道';
      MW.S.ui.timelineMode = 'pro';
      expandedNodes.set('root', true);
      const n = await TrackState.addCustom(name, 'above-bg');
      if (!n) return;
      render();
      const target = lanesEl.querySelector(`[data-lane="trk:${n}"]`);
      if (target) scrollEl.scrollTop = Math.max(0, target.offsetTop - scrollEl.clientHeight / 2);
      MW.toast(`已添加自定义轨道「${name}」 · 默认放在背景上方（右键轨道名可改层级）`, 'ok', 2400);
    }
    if (MW.Timeline) MW.Timeline.addCustomTrack = addCustomTrack;
    async function addTrack(){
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
    // 自定义轨道：在轨道头上按住上下拖动调整顺序
    let customDrag = null;
    gutterEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, [data-trk-layer-menu], .trk-ctl, .layer-ctl')) return;
      const lbl = e.target.closest('.lane-label[data-custom-track]');
      if (!lbl) return;
      customDrag = { n: Number(lbl.dataset.customTrack), startY: e.clientY, moved: false, lbl, target: null, after: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (!customDrag) return;
      if (!customDrag.moved && Math.abs(e.clientY - customDrag.startY) < 4) return;
      customDrag.moved = true;
      const labels = [...gutterEl.querySelectorAll('.lane-label[data-custom-track]')];
      labels.forEach((l) => l.classList.remove('trk-drop-before', 'trk-drop-after'));
      const target = labels.find((l) => { const r = l.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; });
      if (target && target !== customDrag.lbl) {
        const r = target.getBoundingClientRect();
        customDrag.after = e.clientY >= r.top + r.height / 2;
        target.classList.add(customDrag.after ? 'trk-drop-after' : 'trk-drop-before');
        customDrag.target = target;
      } else customDrag.target = null;
      if (e.cancelable) e.preventDefault();
    }, true);
    const cancelCustomDrag = () => {
      if (!customDrag) return;
      customDrag = null;
      gutterEl.querySelectorAll('.lane-label').forEach((l) => l.classList.remove('trk-drop-before', 'trk-drop-after'));
    };
    window.addEventListener('pointercancel', cancelCustomDrag);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (dragging) { e.preventDefault(); e.stopPropagation(); cancelTimelineDrag(); }
      else if (customDrag) { e.preventDefault(); e.stopPropagation(); cancelCustomDrag(); }
    }, true);
    window.addEventListener('pointerup', async () => {
      const d = customDrag; customDrag = null;
      if (!d) return;
      gutterEl.querySelectorAll('.lane-label').forEach((l) => l.classList.remove('trk-drop-before', 'trk-drop-after'));
      if (!d.moved || !d.target) return;
      const cur = TrackState.customTracks().map((t) => t.n);
      const from = cur.indexOf(d.n);
      const tgtN = Number(d.target.dataset.customTrack);
      if (from < 0 || tgtN === d.n) return;
      cur.splice(from, 1);
      let to = cur.indexOf(tgtN);
      if (to < 0) to = cur.length - 1;
      if (d.after) to += 1;
      cur.splice(Math.max(0, Math.min(cur.length, to)), 0, d.n);
      await TrackState.reorderCustom(cur);
    });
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
    document.body.appendChild(t);
    const r = el.getBoundingClientRect();
    const tw = t.offsetWidth || 120, th = t.offsetHeight || 22;
    const left = clamp(r.left, 8, Math.max(8, window.innerWidth - tw - 8));
    const top = r.top > th + 10 ? r.top - th - 4 : clamp(r.bottom + 4, 8, Math.max(8, window.innerHeight - th - 8));
    t.style.left = left + 'px';
    t.style.top = top + 'px';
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
  const ZOOM_MIN = 0.001, ZOOM_MAX = 220, ZOOM_STEPS = 1000;
  function zoomToSlider(z) {
    const v = clamp(Number(z) || 1, ZOOM_MIN, ZOOM_MAX);
    return Math.round(clamp(Math.log(v / ZOOM_MIN) / Math.log(ZOOM_MAX / ZOOM_MIN), 0, 1) * ZOOM_STEPS);
  }
  function sliderToZoom(pos) {
    return ZOOM_MIN * Math.pow(ZOOM_MAX / ZOOM_MIN, clamp(Number(pos) || 0, 0, ZOOM_STEPS) / ZOOM_STEPS);
  }
  function setZoom(z,anchor) {
    const frame=anchor==null?null:(scrollEl.scrollLeft+anchor)/pxPerFrame();
    zoom = clamp(Number(z) || 1, ZOOM_MIN, ZOOM_MAX);
    localStorage.setItem('mw.tlZoom', zoom);
    MW.$('#tlZoom').value = String(zoomToSlider(zoom));
    updateZoomLabel();
    render();
    if(frame==null)scrollToTime(true);else scrollEl.scrollLeft=frameToX(frame)-anchor;refreshTicks?.();showViewport();refreshWindow();
  }
  function fit() {
    if (!scrollEl || !MW.S.tl || !MW.S.tl.totalFrames) return;
    const sec = MW.S.tl.totalFrames / MW.S.tl.fps;
    setZoom(Math.max(1,scrollEl.clientWidth - 90) / Math.max(1, sec));scrollEl.scrollLeft=0;showViewport();
  }

  /* ---------------- 片段复制/粘贴/Alt 拖拽复制（已抽离至 features/timeline/clip-clipboard.js） ---------------- */
  const clipClipboardCtrl = MW.Features.Timeline.createClipClipboard({
    TrackState, showAction, showTime, setShowTime, atBefore, atTokens, atTime,
    lineTimeSpan, selectedTimeSpan,
    getSelectedClip: () => selectedClip, setSelectedClip: (v) => { selectedClip = v; },
    setTimelineActive: (v) => { timelineActive = v; },
    getClipboard: () => clipClipboard, setClipboard: (v) => { clipClipboard = v; },
    render,
  });
  function duplicateClipLineAt(line, opts = {}) { return clipClipboardCtrl.duplicateClipLineAt(line, opts); }
  function copySelectedClip() { return clipClipboardCtrl.copySelectedClip(); }
  async function pasteTimelineClip() { return clipClipboardCtrl.pasteTimelineClip(); }

  /* ---------------- 加视频 ---------------- */
  function openAddVideo(preferred='video.bg', existing='') {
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
        <div class="field"><label>静音</label><label class="vd-mute"><input type="checkbox" id="vdMute"> 拖入时间轴后始终静音</label></div>
        <div class="field"><label for="vdLoopMode">循环方式</label><select class="select" id="vdLoopMode"><option value="0">不循环（播一遍）</option><option value="1">从头循环</option><option value="2">倒退循环（播完倒放再正放）</option></select></div>
      </div>
      <div class="form-grid"><div class="field"><label for="vdIn">素材入点（秒）</label><input class="input" type="number" id="vdIn" value="0" min="0" step="0.1"></div>
      <div class="field"><label for="vdRate">播放速度</label><select class="select" id="vdRate">${[.25,.5,.75,1,1.25,1.5,2,3,4].map(n=>`<option value="${n}" ${n===1?'selected':''}>${n}×</option>`).join('')}</select></div></div>
      <div class="form-note" id="vdNote">背景视频不占剧情时间；整屏视频会占时间（剧情停下等它播完）；画中画也不占。</div>
      <div class="form-note" id="vdLoopNote" style="margin-top:6px">不循环=播一遍；从头循环=播完从头重播；倒退循环=播到末尾倒放再正放往复。选循环后片段可在时间轴上无限拉长。</div>`,
      footer: '<div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="vdOk">插入视频</button></div>',
      mount(box) {
        let mode = 'video.bg', loopMode = '1', scale = '0.5', mute = false;
        const $ = (s) => box.querySelector(s);
        const sec = $('#vdSec'), vol = $('#vdVol'), volVal = $('#vdVolVal');
        const source = $('#vdSrc'), fileInput = $('#vdFile'), ok = $('#vdOk');
        const loopSel = $('#vdLoopMode'), muteBox = $('#vdMute');
        source.value=existing;
        const applyPrefs = (prefs) => {
          if (!prefs) return;
          loopMode = prefs.loop; mute = !!prefs.mute;
          loopSel.value = loopMode;
          muteBox.checked = mute;
        };
        const prefsFor = async (p) => {
          if (!p) return;
          const prefs = await videoAssetPrefsAsync(p, String(p).split(/[\/]/).pop());
          if (source.value.trim() === p || (!source.value.trim() && !fileInput.files[0])) applyPrefs(prefs);
        };
        prefsFor(existing);
        source.addEventListener('change', () => prefsFor(source.value.trim()));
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
        loopSel.onchange = () => { loopMode = loopSel.value; };
        muteBox.onchange = () => { mute = !!muteBox.checked; if (mute) { vol.value = '0'; paintVol(); } };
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
              src = await MW.VideoLibrary.upload(file);
              fileInput.value = ''; source.value = src;
            }
            if (!ok.isConnected || !box.closest('.open') || MW.S.doc !== doc) return;
            const params = { src, in:String(clamp(Number($('#vdIn').value),0,36000)), rate:$('#vdRate').value, dur: String(Math.max(1, Math.round(seconds * fps))), loop: loopMode, volume: mute ? '0' : String(Number(vol.value)) };
            if (mute) params.mute = '1';
            if (mode === 'video.insert') Object.assign(params, { scale, x:'1500', y:'300' });
            // 视频资产在普通模式视频页保存过「超级键」时，新插入的引用自动带上同一套抠像参数。
            try {
              let videos = MW.VideoLibrary?.videos?.() || [];
              const findVideo = (list) => list.find(v => v.path === src) || list.find(v => v.name === String(src).split(/[\/]/).pop());
              let asset = findVideo(videos);
              if (!asset) {
                const r = await MW.api.perfVideos();
                videos = r.videos || [];
                asset = findVideo(videos);
              }
              Object.assign(params, videoKeyScriptParams(asset?.superkey));
            } catch (_) {}
            const stmts=MW.S.tl.stmts;
            const main=stmts.filter(s=>s.block==null && s.advances && s.frames>0 && s.start<=head).at(-1);
            const block=MW.S.tl.blocks?.find(b=>!b.background && b.start<=head && head<b.end);
            // 三种视频都按播放头定位：挂在当前主线片段之后，用偏移时间落进它内部（内核会把等待/剧情段
            // 在视频处切开再续上，不再依赖可能过期的 selection，也不会把第二次插入甩到时间轴末尾）。
            let at;
            if (block) {
              at=block.firstLine; params.at=String(Math.max(0,head-block.start));
            } else if (main) {
              const off=Math.max(0,head-main.start);
              params.at=String(off);
              if (off===0) {
                // 播放头正好在主线片段开头：插到该片段（连同它前面的 <at> 排程）之前，
                // 偏移 0 的定时视频才会从这一刻开始，而不是被排到该片段结束之后。
                let beforeLine=main.line;
                while(beforeLine>1 && /^\s*<at>:/i.test(MW.getLine(beforeLine-1)||'')) beforeLine--;
                at=Math.max(0,beforeLine-1);
              } else at=main.line;
            } else {
              const ip=insertionPoint(head);
              at=Math.max(0,ip.beforeLine-1); params.at=String(Math.max(0,head));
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
    init, render, tick, setZoom, fit, enterSequence, layoutChanged, rulerWindow, openAddVideo, trimLine, moveLineStart, setLineTrack,
    TrackState,
    splitSelectedClip, deleteSelectedClip, addEditAtPlayhead,
    markers: markersOf, addMarkerAt, jumpToMarker, jumpMarker, editMarker, updateMarker, removeMarker,
    quickJump, openClipEditor, registerLaneProvider,
    toolRail: toolRailCtrl,
    get zoom() { return zoom; },
  };
})();