/* ============================================================
   摸工坊 · 普通模式（回声工坊 1:1 复刻）
   ------------------------------------------------------------
   复刻原版交互模型：
     左：项目卡 → 媒体库（6 类）→ 角色配置（+新增）→ 剧本文件（+新增）
     中：多页签工作区
         媒体-类型（卡片网格 + 搜索/筛选/调换/正常）
         角色-某角色（差分卡片）
         剧本-某集（代码编辑器 + 右侧工具条）
     右：带刻度的编辑画布（可点选/拖拽定位）+ 属性面板
         属性行带 [帮助]/[输入]/[选择]/[数值]/[浏览] 操作
     底：按类型变化的变体条（位置/字体/气泡/立绘/背景/音频）

   写入统一走 MW.insertLine / MW.compileNow，与专业模式共享一份剧本。
   媒体定义直接改 doc.media 文本，可撤销。
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- 元数据 ---------------- */
  /* 官方 20 类媒体（回声工坊源码 Medias.py + 内核 SUPPORTED_MEDIA_TYPES）1:1 对齐 */
  const TYPE_META = {
    Pos:        { label: '位置',     color: '#d4529c', icon: 'pin',    editor: 'Pos' },
    FreePos:    { label: '位置',     color: '#d4529c', icon: 'pin',    editor: 'Pos' },
    PosGrid:    { label: '点网格',   color: '#d4529c', icon: 'pin',    editor: 'Pos' },
    BezierCurve:{ label: '贝塞尔曲线', color: '#d4529c', icon: 'pin',   editor: 'Pos' },
    Text:       { label: '字体',     color: '#7a5cc0', icon: 'text',   editor: 'Text' },
    RichText:   { label: '富文本',   color: '#7a5cc0', icon: 'text',   editor: 'Text' },
    StrokeText: { label: '描边字体', color: '#7a5cc0', icon: 'text',   editor: 'Text' },
    HPLabel:    { label: '血条标签', color: '#7a5cc0', icon: 'text',   editor: 'Text' },
    Bubble:     { label: '气泡',     color: '#d4529c', icon: 'bubble', editor: 'Bubble' },
    Balloon:    { label: '气球',     color: '#d4529c', icon: 'bubble', editor: 'Bubble' },
    DynamicBubble:{ label: '动态气泡', color: '#d4529c', icon: 'bubble', editor: 'Bubble' },
    ChatWindow: { label: '聊天窗',   color: '#d4529c', icon: 'bubble', editor: 'Bubble' },
    Animation:  { label: '立绘',     color: '#d4529c', icon: 'user',   editor: 'Animation' },
    Sprite:     { label: '简易精灵立绘',     color: '#d4529c', icon: 'user',   editor: 'Animation' },
    GroupedAnimation:{ label: '组合立绘', color: '#d4529c', icon: 'user', editor: 'Animation' },
    // 注意：HitPoint/Dice 是原版 execute() 按 <hitpoint>/<dice> 动态生成的，
    // 不能写进媒体库（RE_mediadef 白名单不含），故此处不提供。
    BuiltInAnimation:{ label: '内置动画', color: '#d4529c', icon: 'user', editor: 'Animation' },
    Background: { label: '背景',     color: '#d4529c', icon: 'image',  editor: 'Background' },
    Audio:      { label: '音效',     color: '#2fa36b', icon: 'volume', editor: 'Audio' },
    BGM:        { label: '背景音乐', color: '#2fa36b', icon: 'music',  editor: 'Audio' },
  };
  const EDITORS = [
    { key: 'Pos',        label: '位置', hint: 'Pos',        icon: 'pin',    types: ['Pos', 'FreePos', 'PosGrid', 'BezierCurve'] },
    { key: 'Text',       label: '字体', hint: 'Text',       icon: 'text',   types: ['Text', 'RichText', 'StrokeText', 'HPLabel'] },
    { key: 'Bubble',     label: '气泡', hint: 'Bubble',     icon: 'bubble', types: ['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'] },
    { key: 'Animation',  label: '立绘', hint: 'Animation',  icon: 'user',   types: ['Animation', 'Sprite', 'GroupedAnimation', 'BuiltInAnimation'] },
    { key: 'Background', label: '背景', hint: 'Background', icon: 'image',  types: ['Background'] },
    { key: 'Audio',      label: '音频', hint: 'Audio',      icon: 'volume', types: ['Audio', 'BGM'] },
    { key: 'Video',      label: '视频', hint: 'Video',      icon: 'film', types: [] },
  ];
  const VARIANTS = {
    Pos:        [{ t: 'FreePos', n: '位置' }, { t: 'PosGrid', n: '点网格' }, { t: 'BezierCurve', n: '曲线' }],
    Text:       [{ t: 'Text', n: '字体' }, { t: 'StrokeText', n: '描边字体' }, { t: 'RichText', n: '富文本' }, { t: 'HPLabel', n: '血条标签' }],
    Bubble:     [{ t: 'Bubble', n: '气泡' }, { t: 'Balloon', n: '气球' }, { t: 'DynamicBubble', n: '动态气泡' }, { t: 'ChatWindow', n: '聊天窗' }],
    Animation:  [{ t: 'Animation', n: '立绘' }, { t: 'Sprite', n: '简易精灵立绘' }, { t: 'GroupedAnimation', n: '组合立绘' }, { t: 'BuiltInAnimation', n: '内置动画' }],
    Background: [{ t: 'Background', n: '背景' }],
    Audio:      [{ t: 'Audio', n: '音效' }, { t: 'BGM', n: '背景音乐' }],
  };
  /* 官方 NewElementCommand 的按钮表（GUI_TableStruct_ZH.py:3558-3668） */
  const NEW_BUTTONS = {
    Pos: [{ t: 'Pos', n: '固定点' }, { t: 'FreePos', n: '自由点' }, { t: 'PosGrid', n: '点网格' }, { t: 'BezierCurve', n: '曲线' }],
    Text: [{ t: 'Text', n: '字体' }, { t: 'StrokeText', n: '描边字体' }, { t: 'RichText', n: '富文本' }, { t: 'HPLabel', n: '血条标签' }],
    Bubble: [{ t: 'Bubble', n: '气泡' }, { t: 'Balloon', n: '气球' }, { t: 'DynamicBubble', n: '动态气泡' }, { t: 'ChatWindow', n: '聊天窗' }],
    Animation: [{ t: 'Animation', n: '立绘' }, { t: 'Sprite', n: '简易精灵立绘' }, { t: 'Spine', n: 'Spine立绘' }, { t: 'Live2D', n: 'Live2D立绘' }],
    Background: [{ t: 'Background', n: '背景' }],
    Audio: [{ t: 'Audio', n: '音效' }, { t: 'BGM', n: '背景音乐' }],
  };

  const S = {
    media: [], q: '', charQ: '',
    tabs: [], active: '', sel: null, selDiff: null,
    filter: '', swapFrom: null,
    audioMagic: {},
    pickPos: false, pickKey: 'pos', lineSel: 0,
    charOpen: {}, fold: {}, groupFold: {}, menu: null, ready: false,
    ipwSel: null, multi: [], attrClip: null, clipMedia: [], fixed: [], canvasFull: false,
    fitRestore: {},
    videos: [], videoSel: '', videoDoc: null, videoPending: null, videoKeyDraft: {},
    mixPanel: {},
  };
  let root = null;
  let drag = null;
  let previewAudio = null;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const icon = (id, cls) => `<svg class="${cls || ''}"><use href="#i-${id}"/></svg>`;

  /* ---------------- 媒体定义解析（domain/media-codec.js 纯逻辑；前端直读，改完即时生效） ---------------- */
  const MediaCodec = MW.MediaCodec;
  const MEDIA_DEFAULTS = MediaCodec.MEDIA_DEFAULTS;
  const { parseMediaText, ser, patchMediaText } = MediaCodec;
  function groupMedia() { return MediaCodec.groupMedia(S.media, TYPE_META); }

  const CanvasFit = MW.CanvasFit;
  const IPW = MW.Features.EchoNormal.createIPW({
    viewport: () => ({ width: (MW.S.tl && MW.S.tl.width) || 1920, height: (MW.S.tl && MW.S.tl.height) || 1080 }),
    isBuiltinMedia: (src) => MW.isBuiltinMedia?.(src),
    getImage: (src) => MW.Stage?.compositeTools?.getImage?.(src),
    localPoint: (p, off) => MW.Coordinates.localPoint(p, off),
  });
  const { vec, ipwBoxCornerPatch, ipwBoxCorner, ipwPatch } = IPW;
  // 缓存仅属于当前素材文本；编辑即失效，不把预览的默认值写回工程。
  let geometrySource,geometrySize;
  const bubbleGeometries=new Map();
  function bubbleGeometry(obj){
    if(!obj||!['Bubble','Balloon','DynamicBubble'].includes(obj.type)||!MW.Rules?.ready)return null;
    const media=MW.S.doc?.media||'',config=MW.S.doc?.config||{};
    const size=`${config.width}/${config.height}`;
    if(geometrySource!==media||geometrySize!==size){bubbleGeometries.clear();geometrySource=media;geometrySize=size;}
    if(!bubbleGeometries.has(obj.name)){
      const geom=MW.Rules.call('bubbleGeometry',{media,name:obj.name,config:{width:config.width,height:config.height}});
      if(bubbleGeometries.size>=32)bubbleGeometries.clear();
      bubbleGeometries.set(obj.name,geom);
    }
    return bubbleGeometries.get(obj.name);
  }
  function positioned(obj){
    const g=bubbleGeometry(obj);
    if(!g)return obj;
    const headers=Array.isArray(g.headers)?g.headers:[];
    return {...obj,geom:g,args:{...obj.args,pos:[g.x,g.y],mt_pos:[g.textX,g.textY],scale:g.imageScale,
      ht_pos:obj.type==='Balloon'?headers.map(h=>[h.x,h.y]):(headers.length?[g.headerX,g.headerY]:null)}};
  }
  const ipwDots=obj=>IPW.ipwDots(positioned(obj));

  const MediaOps = MW.Features.EchoNormal.createMediaOps({
    MW, S, TYPE_META, codec: MediaCodec,
    syncMedia: (...args) => syncMedia(...args),
    render: (...args) => render(...args),
    activeTab: (...args) => activeTab(...args),
    mediaOf: (...args) => mediaOf(...args),
  });
  const {
    uniqueMediaName, samplePath, sampleFont, sampleRef, makeMediaLine, addMedia,
    importMediaPaths, fileStem, duplicateMedia, deleteMedia, patchMedia,
    reorderDocMedia, sortMedia, moveMedia,
  } = MediaOps;

  const CharOps = MW.Features.EchoNormal.createCharOps({
    MW, S,
    charsRows: (...args) => charsRows(...args),
  });
  const {
    charTableLines, charTableHead, commitChars, charRowIndex, ensureCharHead,
    setCharCell, addChar, addDiff, deleteCharOrDiff, addCustomColumn, deleteCustomColumn,
  } = CharOps;

  /* ---------------- 子模块 ---------------- */
  const CharPage = MW.Features.EchoNormal.createCharPage({
    MW, S, esc, icon,
    charTableLines, charTableHead, commitChars, ensureCharHead, setCharCell, deleteCharOrDiff,
    copyText: (...a) => copyText(...a),
    diffSyntax: (...a) => diffSyntax(...a),
    doApplyDiff: (...a) => doApplyDiff(...a),
    act: (...a) => act(...a),
    render: (...a) => render(...a),
    activeTab: (...a) => activeTab(...a),
    displayImage: (...a) => displayImage(...a),
    spriteCompositeHTML: (...a) => spriteCompositeHTML(...a),
    getRoot: () => root,
  });
  const {
    charGroups, diffsOf, setCharMedia, portraitOf, animMediaOf, charsRows, charField, animNameOf, scrollCharToActive,
    pickedDiffs, diffId, syncDiffSelection, clearDiffPicks, pickDiff, batchCharacters, selectedDiffList, diffRowOf,
    copyDiffRows, pasteDiffRows, pasteDiffAttrs, deleteDiffs, sortDiffs, openDiffMenu, charBody, diffCardHTML,
    bindDiffCards, validCharName, renameChar, renameDiff, openVoiceChooser,
  } = CharPage;

  const MediaTools = MW.Features.EchoNormal.createMediaTools({
    MW, S, esc, TYPE_META, EDITORS, NEW_BUTTONS, MEDIA_DEFAULTS,
    fileStem, makeMediaLine, ser,
    syncMedia: (...a) => syncMedia(...a),
    render: (...a) => render(...a),
    activeTab: (...a) => activeTab(...a),
    patchMedia: (...a) => patchMedia(...a),
    refreshVideoList: (...a) => refreshVideoList(...a),
    getRoot: () => root,
  });
  const {
    batchAdd, onFileDragOver, onFileDrop, hideFileDropHint, copyElements, pasteElements,
    renameMedia, copyAttributes, pasteAttributes, bindAttrDialog,
  } = MediaTools;

  const PropsForm = MW.Features.EchoNormal.createPropsForm({
    MW, S, esc,
    render: (...a) => render(...a),
    activeTab: (...a) => activeTab(...a),
    patchMedia: (...a) => patchMedia(...a),
    setCharCell,
    audioMagicFor: (...a) => audioMagicFor(...a),
    renameMedia: (...a) => renameMedia(...a),
    charsRows, diffsOf, portraitOf, animMediaOf, charField, charTableHead,
  });
  const {
    group, row, btn, labelColorRow, selectRow, boolRow, refRow, listRow, normalizePropertyPath, pathRow, iconListRow, colorRow, posRow,
    fxRgba, fxHex, fxStrokesOf, mixOptionsHTML, propsHTML, diffPropsHTML, INLINE_VALUE_ACT, applyInlineValue, startInlineValueEdit,
    numRow, fmtPos, fmtColor,
  } = PropsForm;

  const VideoPage = MW.Features.EchoNormal.createVideoPage({
    MW, S, TYPE_META, esc, icon, cardKindTag, toolbarHTML, group, row,
    copyText: (...a) => copyText(...a),
    mediaPreviewActive: (...a) => mediaPreviewActive(...a),
    stopAllPlayback: (...a) => stopAllPlayback(...a),
    render: (...a) => render(...a),
    activeTab: (...a) => activeTab(...a),
    getRoot: () => root,
  });
  const {
    refreshVideoList, videoList, selectedVideo, videoURL, videoBody, videoFooterHTML, videoRightHTML,
    bindVideo, handleVideoKey, deleteVideo,
  } = VideoPage;

  const Episodes = MW.Features.EchoNormal.createEpisodes({
    MW, S,
    render: (...a) => render(...a),
    openTab: (...a) => openTab(...a),
    syncMedia: (...a) => syncMedia(...a),
    currentEp: (...a) => currentEp(...a),
  });
  const { activateScript, newEpisode, openEpisodeMenu, moveEpisode, deleteEpisode, openEpisode } = Episodes;

  const DialogsIO = MW.Features.EchoNormal.createDialogsIO({
    MW, S, esc, icon,
    render: (...a) => render(...a),
    syncMedia: (...a) => syncMedia(...a),
    projName: (...a) => projName(...a),
    normalizePropertyPath,
    patchMedia: (...a) => patchMedia(...a),
    getRoot: () => root,
  });
  const {
    openProjectSettings, exportScripts, filePickerSpec, pickNativePath, pickPathFor, openPathPicker,
    checkMediaMissing, openRelocateDialog, maybeRelocate,
  } = DialogsIO;

  /** 每个音频素材各自的“音效魔术师用途”草稿；默认不定义，由玩家按需选择。 */
  function audioMagicFor(name) {
    const map = S.audioMagic && !('mode' in S.audioMagic) ? S.audioMagic : (S.audioMagic = {});
    if (!name) return { mode: 'none', fx: '机器人' };
    if (!map[name] || typeof map[name] !== 'object') map[name] = { mode: 'none', fx: '机器人' };
    return map[name];
  }

  /* ---------------- 数据同步 ---------------- */
  function syncMedia() {
    S.media = parseMediaText(MW.S.doc && MW.S.doc.media);
    if (!S.media.length && MW.S.summary && MW.S.summary.mediaAssets) {
      // 兜底：老工程 media 文本解析失败时，退回服务端解析结果
      S.media = Object.keys(MW.S.summary.mediaAssets).map((n) => ({ name: n, type: 'Background', args: {} }));
    }
    if (S.sel) {
      const again = S.media.find((m) => m.name === S.sel.name);
      S.sel = again || null;
    }
    if (Array.isArray(S.fixed)) {
      S.fixed = S.fixed.filter((n) => S.media.some((m) => m.name === n && m.type !== 'Audio' && m.type !== 'BGM'));
    }
  }
  async function load() {
    try {
      if (MW.S.source?.path && !MW.S.episodes?.length) {
        try { const e = await MW.api.episodes(); if (e && e.episodes) MW.S.episodes = e.episodes; } catch (_) { /* ignore */ }
      }
      if (!MW.S.doc) {
        const r = await MW.api.bootstrap();
        MW.S.doc = r.doc; MW.S.summary = r.summary; MW.S.catalog = r.catalog;
        MW.markSaved?.(MW.S.doc);
        MW.EchoOrder?.ensure?.(MW.S.doc);
      }
      syncMedia();
      S.ready = true;
      setTimeout(maybeRelocate, 700);
      ensureTab();
      if (!S.dbgDone) {
        // 调试参数只应用一次：applyDebug 即使返回 false 也可能改过选中页签/行
        const handled = applyDebug();
        S.dbgDone = true;
        if (handled) { render(); return; }
      }
      render();
    } catch (e) {
      if (root) {
        root.innerHTML = MW.UIState ? MW.UIState.errorHTML({ className: 'en-load-error', title: '加载失败', message: e.message || e, hint: '请检查素材是否完整、本地服务是否在运行，再点「重试」。', actions: [{ html: '<button type="button" class="btn small" data-en-retry>重试</button>' }] }) : `<div class="en-load-error">加载失败：${esc(e.message)}</div>`;
        root.querySelector('[data-en-retry]')?.addEventListener('click', () => { if (root) root.innerHTML = MW.UIState?.loadingHTML?.({ text: '正在重新加载…' }) || ''; load(); });
      }
    }
  }

  /* ---------------- 页签 ---------------- */
  function tabTitle(t) {
    if (t.kind === 'media') return '媒体-' + (EDITORS.find((e) => e.key === t.type) || {}).label;
    if (t.kind === 'char') return '角色-' + t.name;
    return t.ep ? '剧本-' + t.ep : '当前剧本';
  }
  function tabIcon(t) {
    if (t.kind === 'media') return (EDITORS.find((e) => e.key === t.type) || {}).icon || 'layers';
    if (t.kind === 'char') return 'user';
    return 'note';
  }
  function ensureTab() {
    if(!S.tabs.length&&currentEp())activateScript(currentEp());
    if (!S.tabs.length) {
      const tab = { id: 'media-Pos', kind: 'media', type: 'Pos' };
      S.tabs.push(tab);
      S.active = 'media-Pos';
      const first = mediaOf(tab)[0];
      if (first) S.sel = first;
    }
    if (!S.active) S.active = S.tabs[0].id;
  }
  function openTab(tab) {
    const ex = S.tabs.find((t) => t.id === tab.id);
    if (!ex) S.tabs.push(tab);
    S.active = tab.id;
    S.sel = null; S.selDiff = null; S.menu = null;
    if (tab.kind === 'char') {
      const d = diffsOf(tab.name)[0] || 'default';
      S.selDiff = { name: tab.name, diff: d };
      S.sel = animMediaOf(tab.name, d);
    } else if (tab.kind === 'media') {
      // 原版打开页签即选中第一项，右侧属性与画布立刻有内容
      const first = mediaOf(tab)[0];
      if (first) S.sel = first;
    }
    render();
  }
  function closeTab(id) {
    const i = S.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    S.tabs.splice(i, 1);
    if (S.active === id) S.active = S.tabs.length ? S.tabs[Math.max(0, i - 1)].id : '';
    if (!S.tabs.length) ensureTab();
    render();
  }
  function activeTab() {
    return S.tabs.find((t) => t.id === S.active) || null;
  }

  /* ---------------- 渲染 ---------------- */
  function captureScroll() {
    const g = (sel) => { const el = root.querySelector(sel); return el ? el.scrollTop : 0; };
    return { left: g('.en-left'), grid: g('.en-grid-wrap'), props: g('.en-props') };
  }
  function restoreScroll(sc) {
    const s = (sel, v) => { const el = root.querySelector(sel); if (el && v) el.scrollTop = v; };
    s('.en-left', sc.left); s('.en-grid-wrap', sc.grid);
    s('.en-props', sc.props);
  }

  function render() {
    if (!root) return;
    syncDiffSelection();
    const sc = captureScroll();
    const t = activeTab(), old=MW._normEditor;
    const isLive=t?.kind==='script' && (!t.ep || t.ep===currentEp());
    // 同一集的树、页签重绘不应重建文本框、清掉撤销栈或抢走光标。
    const keep=old && isLive && !old.input.readOnly && old.owner===MW.S.doc && old.tab===t.id &&
      old.episode===currentEp() && MW.CommandZh.source(old.input)===MW.S.doc.rgl;
    const resume=keep ? old.keepView() : null;
    if (!keep) { old?.destroy(); MW._normEditor=null; }
    root.innerHTML = `
      ${leftHTML()}
      ${centerHTML(t)}
      ${rightHTML(t)}
      ${t && t.kind !== 'script' ? footerHTML(t) : ''}
      ${S.menu ? `<div class="en-menu" style="left:${S.menu.x}px;top:${S.menu.y}px">${S.menu.items}</div>` : ''}
    `;
    bind();
    if (t?.type === 'Video' && S.videoDoc !== MW.S.doc && !S.videoPending) refreshVideoList(true);
    bindAttrDialog();
    MW.hydrateWildcardImgs?.(root);
    root.querySelectorAll('canvas[data-sp-path]').forEach(cv=>MW.SpineStudio.preview(cv,cv.dataset.spPath));
    root.querySelectorAll('canvas[data-l2d-path]').forEach(cv=>MW.Live2DStudio?.preview(cv,cv.dataset.l2dPath));
    restoreScroll(sc);
    // 仅在显示层解析内置逻辑键，保留媒体定义原文，缩略图与舞台共用一套绘制。
    root.querySelectorAll('canvas[data-en-prop]').forEach(cv=>MW.Stage.propThumb(cv,cv.dataset.enProp));
    root.querySelectorAll('canvas[data-en-bg]').forEach((cv) => {
      const frame = MW.Stage.backgroundThumb(cv.dataset.enBg, cv.width, cv.height);
      cv.getContext('2d').drawImage(frame, 0, 0);
    });
    if (t && t.kind === 'script') {
      // 页签下只挂一份编辑器，不再先构造旧的分页剧本及其事件再销毁。
      const full = root.querySelector('.en-center.full');
      if (full && MW.RGLEditor?.mount) {
        if (!isLive) {
          const ro = document.createElement('div');
          ro.className = 'en-readonly';
          ro.innerHTML = `此页签是非当前集（只读快照）· <button data-open="script-${esc(t.ep)}">切回这一集</button>`;
          ro.querySelector('button').onclick=()=>openEpisode(t.ep);
          full.appendChild(ro);
        }
        const wrap = document.createElement('div');
        wrap.className = 'en-editor-wrap';
        if (keep) {
          wrap.appendChild(old.el); full.appendChild(wrap); resume();
          if (MW.S.selection.line && MW.S.selection.line!==old.getLine() && !old.el.contains(document.activeElement)) {
            old.setLine(MW.S.selection.line);
          }
          old.setDiagnostics(MW.S.diags?.errors||[]);
          return;
        }
        const host = document.createElement('div');
        host.className = 'en-editor-host'; host.id = 'enEditorHost';
        wrap.appendChild(host);
        full.appendChild(wrap);
        const ed = MW.RGLEditor.mount(host, {
          value: isLive ? null : String(t.rgl || ''),
          readOnly: !isLive,
          onLine: (n) => { if(isLive && n && MW.S.mode==='normal' && host.contains(document.activeElement) && n!==MW.S.selection.line) { S.lineSel = n; MW.selectLine(n); } },
        });
        if (ed) {
          if (isLive) S.lineSel=MW.S.selection.line;
          if (S.lineSel) ed.setLine(S.lineSel);
          ed.setDiagnostics((MW.S.diags && MW.S.diags.errors) || []);
          ed.owner=MW.S.doc; ed.tab=t.id; ed.episode=currentEp();
          MW._normEditor = ed;
        }
      }
      return;
    }
    scrollCharToActive();
  }


  function projName() {
    return (MW.S.doc && MW.S.doc.meta && MW.S.doc.meta.name) || '未命名工程';
  }
  function currentEp() {
    return (MW.currentEpisode && MW.currentEpisode()) || (MW.S.source && MW.S.source.episode) || '';
  }
  function sourceLabel() {
    const s = MW.S.source;
    if (s) return `${s.episode || ''}`;
    const b = MW.S.localBundle;
    return b ? (b.episode || b.name || '本地工程') : '摸工坊示例工程';
  }

  function leftHTML() {
    const g = groupMedia();
    const allGroups = charGroups(true);
    const groups = charGroups();
    const eps = MW.S.episodes?.length ? MW.S.episodes : ['当前剧本'];
    return `
      <aside class="en-left">
        <div class="en-banner">
          <div class="bn-art"></div>
          <div class="bn-name" title="${esc(projName())}">${esc(projName())}</div>
          <div class="bn-sub" title="${esc(sourceLabel())}">${esc(sourceLabel())}</div>
        </div>
        <div class="en-left-tools">
          <button data-act="save" title="保存工程"><span class="echo-ico" data-ico="save"></span></button>
          <button data-act="settings" title="项目设置"><span class="echo-ico" data-ico="setting"></span></button>
          <button data-act="import" title="导入工程文件"><span class="echo-ico" data-ico="import"></span></button>
          <button data-act="export" title="导出工程文件"><span class="echo-ico" data-ico="export"></span></button>
          <button data-act="exportScripts" title="导出媒体库…（可自选媒体库/角色表/剧本/台词表）" aria-label="导出媒体库或自选内容">${icon('echo-download')}</button>
          <button data-act="relocate" title="找回素材（素材重定位）" aria-label="找回素材">${icon('echo-folder-search')}</button>
          <button data-act="closeProj" title="关闭工程，返回首页"><span class="echo-ico" data-ico="close"></span></button>
        </div>

        <div class="en-sec${S.fold.media ? ' folded' : ''}">
          <div class="en-sec-head" data-fold="media"><i>${icon('chevron-down')}</i>媒体库</div>
          <div class="en-typelist" ${S.fold.media ? 'style="display:none"' : ''}>
            ${EDITORS.map((e) => {
              const n = (g[e.key] || []).length;
              const on = S.tabs.some((t) => t.id === 'media-' + e.key) && S.active === 'media-' + e.key;
              return `<button class="en-type ${on ? 'active' : ''}" data-open="media-${e.key}">
                ${icon(e.icon)}<span>${e.label}</span><em>(${e.hint})</em><i class="c">${e.key==='Video'?'':n}</i>
              </button>`;
            }).join('')}
          </div>
        </div>

        <div class="en-sec${S.fold.chars ? ' folded' : ''}">
          <div class="en-sec-head" data-fold="chars"><i>${icon('chevron-down')}</i>角色配置
            <button class="add" data-act="allDiffs" title="跨角色筛选、框选和批量修改差分">总表${pickedDiffs.size?` · ${pickedDiffs.size}`:''}</button>
            <button class="add" data-act="newChar" title="新增角色">新增+</button></div>
          ${(allGroups.length > 5 || S.charQ) ? `<div class="en-mini-search">${icon('search')}
            <input id="enCharQ" placeholder="筛选角色…" value="${esc(S.charQ || '')}">${S.charQ ? `<button type="button" class="en-search-clear" data-clear-charq aria-label="清除角色筛选" title="清除筛选">×</button>` : ''}</div>` : ''}
          <div class="en-chars" id="enChars" ${S.fold.chars ? 'style="display:none"' : ''}>
            ${groups.length ? groups.map((gr) => {
              const on = S.active === 'char-' + gr.name;
              const open = !!S.charOpen[gr.name];
              return `<div class="en-cgroup ${on ? 'active' : ''}">
                <button class="en-char" data-open="char-${esc(gr.name)}" title="${esc(gr.name)}">
                  <span class="dot" style="--dot:${esc(gr.color)}"></span>
                  <span class="nm">${esc(gr.name)}</span>
                  ${gr.diffs.length > 1 ? `<i class="sub">${gr.diffs.length}</i>` : ''}
                </button>
              </div>`;
            }).join('') : `<div class="en-empty-mini">（无角色）</div>`}
          </div>
        </div>

        <div class="en-sec${S.fold.eps ? ' folded' : ''}">
          <div class="en-sec-head" data-fold="eps"><i>${icon('chevron-down')}</i>剧本文件
            <button class="add" data-act="newEp" title="新增剧本">新增+</button></div>
          <div class="en-eps" ${S.fold.eps ? 'style="display:none"' : ''}>
            ${eps.length ? eps.map((e) => {
              const on = S.active === 'script-' + e;
              const cur = currentEp() === e;
              return `<button class="en-file ${on ? 'active' : ''}" data-open="script-${esc(e)}" data-script-file="${esc(e)}" title="${esc(e)}">
                ${icon('note')}<span>${esc(e)}</span>${cur ? '<i class="cur">●</i>' : ''}
              </button>`;
            }).join('') : `<div class="en-file empty">（未载入回声工程）</div>`}
          </div>
        </div>
      </aside>`;
  }


  /* ---------------- 中：页签 + 主体 ---------------- */
  function centerHTML(t) {
    const bar = `<div class="en-tabbar">
      ${S.tabs.map((x) => `<div class="en-tab ${x.id === S.active ? 'active' : ''}" data-tab="${esc(x.id)}" title="${esc(tabTitle(x))}（右键查看更多页签操作）">
        ${icon(tabIcon(x), 'en-tab-ico')}
        <span>${esc(tabTitle(x))}</span>
        <button class="x" data-close="${esc(x.id)}" title="关闭">${icon('close')}</button>
      </div>`).join('')}
      <button class="en-tab-new" data-act="newTab" title="新开媒体页签">${icon('plus')}</button>
    </div>`;

    if(t?.type==='Video')return `<section class="en-center">${bar}${videoBody(t)}</section>`;
    if (!t) return `<section class="en-center full">${bar}${MW.UIState ? MW.UIState.emptyHTML({ icon: 'panel-left-open', title: '从左侧媒体库打开一个页签', hint: '支持角色、背景、音频、视频、气泡和文字等素材。', className: 'en-empty' }) : '<div class="en-empty">从左侧媒体库打开一个页签</div>'}</section>`;
    if (t.kind === 'script') return `<section class="en-center full">${bar}</section>`;
    if (t.kind === 'char') return `<section class="en-center">${bar}${charBody(t)}</section>`;
    return `<section class="en-center">${bar}${mediaBody(t)}</section>`;
  }


  function toolbarHTML(t, count, placeholder) {
    const opts = filterOptions(t);
    const cur = opts.some((o) => o.value === S.filter) ? S.filter : '';
    return `<div class="en-toolbar">
      <div class="en-search">
        <input id="enSearch" placeholder="${esc(placeholder || '搜索材料名…')}" value="${esc(S.q)}">
        <button data-act="search">搜索</button>
      </div>
      ${opts.length ? `<select class="en-filter" id="enFilter" title="按素材类型筛选">
        <option value="">全部</option>
        ${opts.map((o) => `<option value="${esc(o.value)}" ${cur === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
      </select>` : ''}
      <span class="en-count">${count}</span>
    </div>`;
  }
  function filterOptions(t) {
    if (t.kind === 'char' || t.type === 'Video') return [];
    const ed = EDITORS.find((e) => e.key === t.type);
    if (!ed || !ed.types.length) return [];
    if (t.type === 'Audio') return [{ value: 'BGM', label: '背景音乐' }, { value: 'Audio', label: '音频' }];
    const labels = {
      Pos: { Pos: '固定点', FreePos: '自由点', PosGrid: '点网格', BezierCurve: '曲线' },
      Text: { Text: '字体', StrokeText: '描边字体', RichText: '富文本', HPLabel: '血条标签' },
      Bubble: { Bubble: '气泡', Balloon: '气球', DynamicBubble: '动态气泡', ChatWindow: '聊天窗' },
      Animation: { Animation: '立绘', Sprite: '简易精灵立绘', GroupedAnimation: '组合立绘', BuiltInAnimation: '内置动画' },
      Background: { Background: '背景' },
    }[t.type] || {};
    const order = Object.keys(labels);
    const types = order.length ? order.filter((type) => ed.types.includes(type)) : ed.types;
    return types.filter((type) => TYPE_META[type]).map((type) => ({ value: type, label: labels[type] || TYPE_META[type].label || type }));
  }

  function mediaOf(t) {
    const ed = EDITORS.find((e) => e.key === t.type) || { types: [] };
    let list = S.media.filter((m) => ed.types.indexOf(m.type) >= 0);
    const q = (S.q || '').trim().toLowerCase();
    if (q) list = list.filter((m) => String(m.name).toLowerCase().includes(q));
    if (S.filter && filterOptions(t).some((o) => o.value === S.filter)) list = list.filter((m) => m.type === S.filter);
    return list;
  }

  function openLive2D(editing){
    const characters=[...new Set(charsRows().map(r=>r.Name).filter(Boolean))];
    MW.Live2DStudio.open({editing,characters,commit(rows,actor){
      const doc=MW.S.doc, used=new Set(S.media.map(m=>m.name)), portraits={...doc.portraits};
      const claim=(base,set)=>{let n=base,i=2;while(set.has(n))n=base+'_'+i++;set.add(n);return n;};
      let media=doc.media||'', chars=doc.chars;
      if(editing){
        media=MediaCodec.patchMediaText(media,editing.name,'filepath',rows[0].path);
        if(!parseMediaText(media).some(m=>m.name===editing.name&&m.args.filepath===rows[0].path))throw Error('原立绘已改变，请重新打开');
        for(const r of charsRows())if(r.Animation===editing.name)portraits[r.Name]={...portraits[r.Name],[r.Subtype||'default']:rows[0].path};
      }else{
        for(const row of rows){
          row.name=claim(row.name,used);
          const x=Math.round((1920-row.view.w)/2),y=1080-row.view.h;
          media+=`${media&&!media.endsWith('\n')?'\n':''}${row.name} = Animation(filepath=${MediaCodec.ser(row.path)}, scale=1, pos=(${x},${y}), tick=1, loop=True)\n`;
        }
        if(actor){
          const lines=charTableLines(),head=ensureCharHead(lines),base=charsRows().filter(r=>r.Name===actor);
          if(!base.length||!head.includes('Animation')||!head.includes('Subtype'))throw Error('请检查角色表的差分与立绘列');
          const template=base.find(r=>r.Subtype==='default')||base[0],diffs=new Set(diffsOf(actor));
          portraits[actor]={...portraits[actor]};
          for(const row of rows){
            row.diff=claim(row.diff,diffs);
            const record={...template,Name:actor,Subtype:row.diff,Animation:row.name};
            lines.push(head.map(k=>record[k]??'').join('\t'));portraits[actor][row.diff]=row.path;
          }
          chars=lines.join('\n');
        }
      }
      MW.mark(editing?'切换 Live2D 差分':'导入 Live2D 立绘');Object.assign(doc,{media,chars,portraits});
      S.q='';S.filter='';S.multi=[];syncMedia();S.sel=S.media.find(m=>m.name===rows[0].name);
      MW.compileSoon();render();return editing?`已更新 ${editing.name}`:`已导入 ${rows.length} 个 Live2D 立绘`;
    }});
  }
  function openSpine(editing){
    const characters=[...new Set(charsRows().map(r=>r.Name).filter(Boolean))];
    MW.SpineStudio.open({editing,characters,commit(rows,actor){
      const doc=MW.S.doc, used=new Set(S.media.map(m=>m.name)), portraits={...doc.portraits};
      const claim=(base,set)=>{let n=base,i=2;while(set.has(n))n=base+'_'+i++;set.add(n);return n;};
      let media=doc.media||'', chars=doc.chars;
      if(editing){
        media=MediaCodec.patchMediaText(media,editing.name,'filepath',rows[0].path);
        if(!parseMediaText(media).some(m=>m.name===editing.name&&m.args.filepath===rows[0].path))throw Error('原立绘已改变，请重新打开');
        for(const r of charsRows())if(r.Animation===editing.name)portraits[r.Name]={...portraits[r.Name],[r.Subtype||'default']:rows[0].path};
      }else{
        for(const row of rows){
          row.name=claim(row.name,used);
          const x=Math.round((1920-row.view.w)/2),y=1080-row.view.h;
          media+=`${media&&!media.endsWith('\n')?'\n':''}${row.name} = Animation(filepath=${MediaCodec.ser(row.path)}, scale=1, pos=(${x},${y}), tick=1, loop=True)\n`;
        }
        if(actor){
          const lines=charTableLines(),head=ensureCharHead(lines),base=charsRows().filter(r=>r.Name===actor);
          if(!base.length||!head.includes('Animation')||!head.includes('Subtype'))throw Error('请检查角色表的差分与立绘列');
          const template=base.find(r=>r.Subtype==='default')||base[0],diffs=new Set(diffsOf(actor));
          portraits[actor]={...portraits[actor]};
          for(const row of rows){
            row.diff=claim(row.diff,diffs);
            const record={...template,Name:actor,Subtype:row.diff,Animation:row.name};
            lines.push(head.map(k=>record[k]??'').join('\t'));portraits[actor][row.diff]=row.path;
          }
          chars=lines.join('\n');
        }
      }
      MW.mark(editing?'切换 Spine 差分':'导入 Spine 立绘');Object.assign(doc,{media,chars,portraits});
      S.q='';S.filter='';S.multi=[];syncMedia();S.sel=S.media.find(m=>m.name===rows[0].name);
      MW.S.ui.dirty=true;MW.compileNow();MW.emit('doc');render();
      return editing?'已更新 '+editing.name:`已导入 ${rows.length} 个立绘`+(actor?`，用 [${actor}.${rows[0].diff}] 切换`:'');
    }});
  }

  function mediaBody(t) {
    const list = mediaOf(t);
    const ed = EDITORS.find((e) => e.key === t.type) || { label: t.type };
    const qText = (S.q || '').trim();
    const hasTypeFilter = !!(S.filter && filterOptions(t).some((o) => o.value === S.filter));
    const filtering = !!(qText || hasTypeFilter);
    const emptyEl = filtering
      ? (MW.UIState
          ? MW.UIState.emptyHTML({
              icon: 'search',
              title: '没有匹配的素材',
              hint: qText ? `关键词「${qText}」没有命中结果，清空筛选可查看全部分类。` : '当前类型筛选下没有素材，清空筛选可查看全部。',
              className: 'en-empty',
              actions: [{ html: '<button type="button" class="btn sm" data-act="clear-filter">清空筛选</button>' }],
            })
          : '<div class="en-empty">没有匹配的素材</div>')
      : (MW.UIState ? MW.UIState.emptyHTML({ icon: 'library-big', title: '这个分类下没有材料', hint: '可以在左侧切换分类，或导入新的素材。', className: 'en-empty' }) : '<div class="en-empty">这个分类下没有材料</div>');
    return `${toolbarHTML(t, list.length, '搜索' + ed.label + '名…')}
      <div class="en-grid-wrap">
        <div class="en-grid">
          ${list.length ? list.map((m, i) => cardHTML(m, i, t)).join('') : emptyEl}
        </div>
      </div>`;
  }


  function displayImage(path, selection) {
    if (!path || MW.isBuiltinMedia?.(path)) return '';
    if (!/^char:/.test(path)) return path;
    const variant = selection && portraitOf(selection.name, selection.diff);
    return variant && !/^char:/.test(variant) ? variant : path.slice(5).replace(/^(liu|cui)$/, '$1-normal');
  }
  function isImagePath(p) {

    const k = String(p || '').trim();
    if (!k || MW.isBuiltinMedia?.(k)) return false;
    return /\.(png|jpe?g|webp|gif|bmp)$/i.test(k);
  }
  function groupedPreviewPath(m) {
    const subs = Array.isArray(m?.args?.subanimation_list) ? m.args.subanimation_list : [];
    for (const sref of subs) {
      const cname = String(sref || '').trim().replace(/^\$/, '');
      if (!cname || cname === 'None') continue;
      const sub = S.media.find((x) => x.name === cname);
      if (sub) {
        const p = displayImage(sub.args?.filepath || sub.args?.image || '');
        if (p) return p;
      }
    }
    return '';
  }
  function spriteCompositeHTML(m, path, extraAttrs = '', selection = null) {
    const a = m?.args || {};
    const base = path ? displayImage(path, selection) : (m?.type === 'GroupedAnimation' ? groupedPreviewPath(m) : '');
    if (!base) return '';
    const baseImg = MW.imgAttrs(base, '', extraAttrs);
    if (m?.type !== 'Sprite') return baseImg;
    // 分层图规则统一走 MW.spriteFaceSpec（与内核 sprite_anim_meta 对齐）。
    const { eye, mouth } = MW.spriteFaceSpec(a);
    if (!eye && !mouth) return baseImg;
    return `<div class="en-sprite-stack">${baseImg}${eye ? MW.imgAttrs(eye, 'overlay', 'draggable="false"') : ''}${mouth ? MW.imgAttrs(mouth, 'overlay', 'draggable="false"') : ''}</div>`;
  }
  /* 媒体卡片类型标识：角色立绘细分 Spine / 简易精灵 / 普通立绘，其余媒体按原版类型名显示。 */
  const CARD_KIND_LABEL = {
    Pos: '固定点', FreePos: '自由点', PosGrid: '点网格', BezierCurve: '贝塞尔曲线',
    Text: '字体', RichText: '富文本', StrokeText: '描边字体', HPLabel: '血条标签',
    Bubble: '气泡', Balloon: '气球', DynamicBubble: '动态气泡', ChatWindow: '聊天窗',
    Animation: '普通立绘', Sprite: '简易精灵立绘', GroupedAnimation: '组合立绘', BuiltInAnimation: '内置动画',
    Background: '背景', Audio: '音效', BGM: '背景音乐', Video: '视频',
  };
  function cardKindLabel(type, source) {
    if (type === 'Animation' && MW.Live2D?.is?.(source)) return 'Live2D立绘';
    if (type === 'Animation' && MW.Spine?.is?.(source)) return 'Spine立绘';
    return CARD_KIND_LABEL[type] || (TYPE_META[type] && TYPE_META[type].label) || String(type || '');
  }
  function cardKindTag(type, source) {
    const label = cardKindLabel(type, source);
    if (!label) return '';
    return `<small class="en-card-type" data-card-kind="${esc(type || '')}" title="素材类型：${esc(label)}">${esc(label)}</small>`;
  }

  function cardHTML(m, i, t) {
    const meta = TYPE_META[m.type] || { label: m.type, color: '#d4529c', icon: 'layers' };
    const source = m.args.filepath || m.args.image || '';
    const path = displayImage(source);
    const isImg = /^char:/.test(source) || isImagePath(path) || (m.type === 'GroupedAnimation' && !!groupedPreviewPath(m));
    const fit = m.type === 'Background' ? 'cover' : 'contain';
    const sel = (S.multi.indexOf(m.name) >= 0 || (S.sel && S.sel.name === m.name)) ? 'sel' : '';
    let body;
    if (m.type === 'Background' && /^bg:/.test(path)) body = `<canvas data-en-bg="${esc(path)}" width="384" height="216"></canvas>`;
    else if (m.type === 'Background' && ECHO_BG_SOLID[String(source || '').trim().toLowerCase()]) {
      const col = ECHO_BG_SOLID[String(source).trim().toLowerCase()];
      body = `<div class="card-bg-solid" style="width:100%;height:100%;background:${col}"></div>`;
    } else if (m.type === 'Background' && ECHO_EMPTY_KEYS.has(String(source || '').trim().toLowerCase())) {
      body = `<div class="card-bg-empty"><span>透明底</span></div>`;
    }
    else if (/^prop:/.test(source)) body=`<canvas data-en-prop="${esc(source)}" width="384" height="216"></canvas>`;
    else if (isImg) body = spriteCompositeHTML(m, source, `loading="lazy" style="object-fit:${fit}" onerror="this.style.display='none'"`);
    else if (['Text', 'RichText', 'StrokeText', 'HPLabel'].includes(m.type)) {
      const sample=MW.Stage.textSample(m,'测试文本 Aa 123');
      body = `<div class="card-text-preview"><img data-font-card="${esc(m.name)}" alt="测试文本 Aa 123" src="${sample.url}" width="${sample.width}" height="${sample.height}" draggable="false"></div>`;
    } else if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(m.type)) {
      body = `<div class="card-bubble-preview">${icon('bubble')}<span>${esc(meta.label)} · 测试气泡</span></div>`;
    } else if (m.type === 'PosGrid') {
      body = `<div class="card-grid-preview"></div>`;
    } else if (m.type === 'BezierCurve') {
      body = `<div class="card-curve-preview"><svg viewBox="0 0 100 60"><path class="en-card-curve-path" d="M8 52 C 25 5, 70 5, 92 44" fill="none" stroke-width="2"/></svg></div>`;
    } else if (m.type === 'BGM' || m.type === 'Audio') {
      body = `<div class="card-audio-preview">${icon(m.type === 'BGM' ? 'music' : 'volume')}<span>${esc(m.type)}</span></div>`;
    } else {
      body = `<div class="ph">${icon(meta.icon)}</div>`;
    }
    const lbl = MW.EchoLabels?.resolve ? MW.EchoLabels.resolve(m.args?.label_color) : null;
    const headAttr = lbl ? ` data-label-color="${esc(lbl.key)}" style="background:${lbl.hex};color:${lbl.ink}" title="标色：${esc(lbl.zh)}（${esc(lbl.key)}）"` : '';
    const dot = lbl ? '' : `<span class="en-card-kind" style="--kind:${meta.color}"></span>`;
    return `<button class="en-card ${sel}" data-card="${i}" aria-pressed="${!!sel}" title="${esc(m.name)}">
      <div class="head en-card-head"${headAttr}>${dot}<span class="en-card-title">${esc(m.name)}</span>${cardKindTag(m.type, source)}</div>
      <div class="body">${body}</div>
    </button>`;
  }

  /* ---------------- 右：画布 + 属性 ---------------- */
  function rightHTML(t) {
    if (t && t.kind === 'script') return '';
    if (t && t.type === 'Video') return videoRightHTML(t);
    return `<aside class="en-right">
      ${canvasHTML(t)}
      <div class="en-props" id="enProps">${propsHTML(t)}</div>
    </aside>`;
  }

  /* 固定预览：对齐回声 MDFPreviewCanvas.fixed_media / set_fix
     （GUI_PreviewCanvas.py:286-353,634-644；GUI_SectionElement.py:73-76）。
     固定媒体先绘在画布底层（相当于 empty_canvas），当前选中的媒体再叠在其上层；
     Ctrl+E 固定当前选中，Ctrl+Q / 右键「解除固定预览」清空固定层。 */
  function fixedMedia() {
    return (Array.isArray(S.fixed) ? S.fixed : [])
      .map((name) => S.media.find((m) => m.name === name))
      .filter((m) => m && m.type !== 'Audio' && m.type !== 'BGM');
  }
  function fixPreview(name) {
    const m = name ? S.media.find((x) => x.name === name) : null;
    if (!m) return MW.toast('先选一个材料再固定预览', 'warn');
    if (m.type === 'Audio' || m.type === 'BGM') return MW.toast('音频类不能固定预览', 'warn');
    if (!Array.isArray(S.fixed)) S.fixed = [];
    if (S.fixed.includes(m.name)) return MW.toast('「' + m.name + '」已固定预览', 'ok', 1400);
    S.fixed.push(m.name);
    render();
    return MW.toast('已固定预览「' + m.name + '」· Ctrl+Q 解除', 'ok', 1600);
  }
  function unfixPreview() {
    if (!fixedMedia().length) return MW.toast('当前没有固定预览', 'warn', 1400);
    S.fixed = [];
    render();
    return MW.toast('已解除固定预览', 'ok', 1400);
  }
  function canvasTarget() {
    // 画布要显示的对象：选中的材料 / 选中的差分；固定层另由 canvasHTML 先绘在底层
    if (S.selDiff) {
      const m = animMediaOf(S.selDiff.name, S.selDiff.diff);
      if (m) return m;
      const p = portraitOf(S.selDiff.name, S.selDiff.diff);
      return p ? { name: S.selDiff.name + '_' + S.selDiff.diff, type: 'Animation', args: { filepath: p, pos: [0, 0], scale: 1 } } : null;
    }
    return S.sel;
  }

  /* ===== 官方 IPW 交互式编辑点（InteractiveDot 六类 + 控制/锚点） =====
   * 源码依据：GUI_PreviewCanvas.py:23-188 InteractiveDot、384-472 update_dotview、
   * 515-623 update_edit / adjust_selected_point。
   * 颜色语义：green=位置+缩放、blue=文本位置、purple=聊天窗子区、
   * magenta=动态气泡文本范围、orange=点网格起止、red=动画左右界、
   * control=贝塞尔控制点、anchor=贝塞尔锚点。
   */
  const IPW_COLORS = {
    green: '#00aa00', blue: '#0000bb', purple: '#aa00aa',
    magenta: '#dd00aa', orange: '#ddaa00', red: '#aa0000',
    control: '#00aaaa', anchor: '#00aaaa',
  };
  const IPW_HELP = {
    green: '位置 + 缩放', blue: '文本位置', purple: '聊天窗子区',
    magenta: '动态气泡文本范围', orange: '点网格起止', red: '动画左右界',
    control: '曲线控制点', anchor: '曲线锚点',
  };
  function ipwHTML(obj) {
    const dots = ipwDots(obj);
    if (!dots.length) return '';
    const box = (d) => {
      if (d.mode !== 'posScale' || !d.p2) return '';
      const x = Math.min(d.p1[0], d.p2[0]), y = Math.min(d.p1[1], d.p2[1]);
      const w = Math.abs(d.p2[0] - d.p1[0]), h = Math.abs(d.p2[1] - d.p1[1]);
      return `<i class="ipw-box ${d.color}" data-ipw-box="${d.id}" title="拖动移动图片 · 拖四角等比例缩放" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;--dot:${IPW_COLORS[d.color]}"></i>`;
    };
    const line = (d) => {
      if (d.mode === 'posScale' || d.mode === 'point' || d.mode === 'xField' || !d.p2) return '';
      const [x1, y1] = d.p1, [x2, y2] = d.p2;
      const len = Math.hypot(x2 - x1, y2 - y1);
      const ang = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
      return `<i class="ipw-line" data-ipw-line="${d.id}" style="left:${x1}px;top:${y1}px;width:${len}px;transform:rotate(${ang}deg);background:${IPW_COLORS[d.color]}"></i>`;
    };
    const pt = (d, which, p) => {
      const corner = d.mode === 'posScale';
      const names = { p1: corner ? '左上角' : '起点', p2: corner ? '右下角' : '终点', p3: '右上角', p4: '左下角' };
      const resizeCls = corner && (which === 'p1' || which === 'p2') ? 'ipw-nwse' : corner ? 'ipw-nesw' : '';
      return `<i class="ipw-dot ${d.color} ${which} ${resizeCls}" data-ipw="${d.id}" data-p="${which}" title="${IPW_HELP[d.color]} · ${names[which] || which}" style="left:${p[0]}px;top:${p[1]}px;--dot:${IPW_COLORS[d.color]}"></i>`;
    };
    const handles = (d) => {
      if (d.mode === 'posScale' && d.p2) {
        return pt(d, 'p1', d.p1) + pt(d, 'p2', d.p2)
          + pt(d, 'p3', [d.p2[0], d.p1[1]]) + pt(d, 'p4', [d.p1[0], d.p2[1]]);
      }
      return pt(d, 'p1', d.p1) + (!d.noP2 && d.mode !== 'point' && d.mode !== 'xField' && d.mode !== 'control' && d.p2 ? pt(d, 'p2', d.p2) : '');
    };
    return `<div class="ipw-layer" id="ipwLayer">${dots.map(box).join('')}${dots.map(line).join('')}${dots.map(handles).join('')}</div>`;
  }
  function ipwRefine(deltaKeys) {
    const sel = S.ipwSel;
    if (!sel) return false;
    const obj = canvasTarget();
    if (!obj) return false;
    const d = ipwDots(obj).find((x) => x.id === sel.id);
    if (!d) return false;
    const cur = d.mode === 'posScale' ? ipwBoxCorner(d, sel.which) : (sel.which === 'p1' ? d.p1 : (d.p2 || d.p1));
    const np = [cur[0] + deltaKeys[0], cur[1] + deltaKeys[1]];
    const patch = d.mode === 'posScale'
      ? ipwBoxCornerPatch(d, sel.which, np)
      : ipwPatch(d, sel.which, sel.which === 'p1' ? np : d.p1, sel.which === 'p2' ? np : (d.p2 || np), obj);
    patchMedia(obj.name, patch, '微调交互点');
    return true;
  }

  function rgbaOf(c, fallback) {
    if (!Array.isArray(c)) return fallback || 'rgba(0,0,0,1)';
    return `rgba(${c[0] || 0},${c[1] || 0},${c[2] || 0},${(c[3] == null ? 255 : c[3]) / 255})`;
  }
  /* 回声内置色键（MediaObj.cmap） */
  const ECHO_BG_SOLID = {
    black: '#000000',
    white: '#ffffff',
    greenscreen: 'rgb(0,177,64)',
    notetext: 'rgb(118,185,0)',
  };
  const ECHO_EMPTY_KEYS = new Set(['', 'empty', 'none', 'na', 'transparent']);
  function textAppearanceCSS(obj){
    const style=MW.Rules.call('textStyle',{type:obj.type,args:obj.args||{}}),family=MW.Stage?.fontFamily?.(style.font)||'';
    const ws=Array.isArray(style.strokes)&&style.strokes.length?style.strokes:[];
    const widest=ws.length?ws.reduce((a,b)=>(+b.width||0)>(+a.width||0)?b:a):{width:style.strokeWidth,color:style.strokeColor};
    const stroke=widest.width>0?`-webkit-text-stroke:${widest.width*2}px ${widest.color};paint-order:stroke fill;`:'';
    return `color:${style.color};${family?'font-family:'+family+';':''}${stroke}text-shadow:none;`;
  }
  // 只造测试内容，不在 CSS 重算宽高、行距、旋转或字体。真实字形在 bindCanvas 内绘制。
  // opts.headerPos 用于 DynamicBubble：Echo 撑开时头文本在 ht_pos 超过 mt_end 后会随拉伸区顺移。
  function bubbleTestTextHTML(obj, opts = {}) {
    const geom=opts.geom||bubbleGeometry(obj);
    if(!geom)return '';
    const unit='测试文本';
    function sampleLines(b,count){
      const out=[];
      const limit=Math.min(4096,Math.max(1,b.lineLimit));
      for(let i=0;i<count;i++){
        const n=Math.max(1,Math.floor(limit*(count-i)/count));
        out.push(b.mainHpStyle?`${i+5}/${count+5}`:unit.repeat(Math.ceil(n/unit.length)).slice(0,n));
      }
      return out;
    }
    function layer(b,slot,count){
      const fs=b.fontSize,limit=Math.min(4096,Math.max(1,b.lineLimit));
      const ld=b.lineDistance,est=b.lineNumEst;
      let body='';
      for(const sample of sampleLines(b,count)) body+=`<div style="opacity:0">${esc(sample)}</div>`;
      const style=`left:${b.textX}px;top:${b.textY}px;width:${fs*limit}px;height:${fs*ld*est}px;font-size:${fs}px;line-height:${fs*ld}px;transform:rotate(${b.textRotate||0}deg)`;
      return `<div class="cv-bubble-text" data-slot="${slot}" data-type-plan="${esc(JSON.stringify(b))}" style="${esc(style)}">${body}</div>`;
    }
    const {font,fontSize,lineLimit,lineDistance,lineNumEst,align,verticalAlign,textX,textY,textRotate,textColor,textStyle,mainHpStyle}=geom;
    const main={shape:'none',font,fontSize,lineLimit,lineDistance,lineNumEst,align,verticalAlign,textX,textY,textRotate,textColor,textStyle,mainHpStyle};
    let out=layer(main,'main',Math.min(256,Math.max(1,Math.floor(lineNumEst)-1)));
    const hp=opts.headerPos||null;
    geom.headers.forEach((h,i)=>{
      const hx=hp&&Number.isFinite(hp.x)?hp.x:h.x;
      const hy=hp&&Number.isFinite(hp.y)?hp.y:h.y;
      out+=layer({...MW.Stage.headerBubble(h,geom),textX:hx,textY:hy,textRotate:h.rotate,
        textStyle:h.textStyle,textColor:h.color,lineNumEst:1,mainHpStyle:h.hpStyle},i,1);
    });
    return out;
  }
  function bubbleSampleLines(geom){
    const count=Math.min(256,Math.max(1,Math.floor(geom.lineNumEst)-1));
    const limit=Math.min(4096,Math.max(1,geom.lineLimit));
    const unit='测试文本';
    const out=[];
    for(let i=0;i<count;i++){
      const n=Math.max(1,Math.floor(limit*(count-i)/count));
      out.push(geom.mainHpStyle?`${i+5}/${count+5}`:unit.repeat(Math.ceil(n/unit.length)).slice(0,n));
    }
    return out.join('\n');
  }
  function previewContent(obj) {
    if (!obj) return '';
    const a = obj.args || {};
    const ty = obj.type;
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    const source = a.filepath || a.image || '';
    const srcLow = String(source || '').trim().toLowerCase();
    if (ty === 'Background' && /^bg:/.test(source)) {
      return `<canvas data-en-bg="${esc(source)}" width="${W}" height="${H}"></canvas>`;
    }
    if (/^prop:/.test(source)) return `<canvas data-en-prop="${esc(source)}" width="320" height="260"></canvas>`;
    if (ty === 'Background') {
      if (ECHO_BG_SOLID[srcLow]) return `<div class="cv-demo-bgsolid" style="width:${W}px;height:${H}px;background:${ECHO_BG_SOLID[srcLow]}"></div>`;
      if (!srcLow || ECHO_EMPTY_KEYS.has(srcLow)) return `<div class="cv-demo-bgempty" style="width:${W}px;height:${H}px"></div>`;
    }
    const path = displayImage(source, S.selDiff);
    if ((ty === 'Animation' || ty === 'Sprite') && (/^char:/.test(source) || /^(liu|cui)-[a-z]+$/.test(path) || isImagePath(path))) {
      if(MW.Live2D?.is(source))return `<canvas data-l2d-path="${esc(source)}" class="sp-live" aria-label="Live2D 动态预览"></canvas>`;
      if(MW.Spine.is(source))return `<canvas data-sp-path="${esc(source)}" class="sp-live" aria-label="Spine 动态预览"></canvas>`;
      // 回声 Animation/Sprite：media = 原图像素 × scale，左上角贴在 pos，不能强加 1000px 高度。
      // 兼容摸工坊旧原生媒体：显式 height + anchor='bottom' 时保留 height 属性与底部锚点。
      const extra = a.height != null
        ? `height="${Math.max(1, Number(a.height) || 1000)}" draggable="false"`
        : 'draggable="false"';
      if (/^char:/.test(source) || /^(liu|cui)-[a-z]+$/.test(path) || isImagePath(path)) return spriteCompositeHTML(obj, source, extra, S.selDiff);
    }
    if (ty === 'GroupedAnimation') {
      const gHtml = spriteCompositeHTML(obj, '', 'draggable="false"');
      if (gHtml) return gHtml;
    }
    if ((ty === 'Animation' || ty === 'Sprite') && (!srcLow || ECHO_EMPTY_KEYS.has(srcLow))) return '';
    const hasImg = isImagePath(path);
    if (['Text', 'RichText', 'StrokeText', 'HPLabel'].includes(ty)) {
      const size = Number(a.fontsize) || 40;
      const txt = ty === 'HPLabel' ? (a.marker || 'A/B').replace('A', '5').replace('B', '10') : '测试文本 Aa 123';
      const color = rgbaOf(a.color, 'rgba(0,0,0,1)');
      const edge = textAppearanceCSS(obj);
      // 用工程里填的 fontfile（与舞台绘制同一套 FontFace 加载）而非系统 --font-ui，
      // 保证媒体检查器预览字形与预览播放一致；字体就绪后由 asset-loaded 重绘。
      // 字段优先级对齐内核 bubble_geom：fontfile → font_file。
      const family = MW.Stage?.fontFamily?.(a.fontfile || a.font_file) || '';
      const sample=MW.Stage.textSample(obj,txt);
      const txtStyle = `font-size:${size}px;color:${color};${family ? 'font-family:' + family + ';' : ''}${edge}`;
      return `<div class="cv-demo-text" style="${esc(txtStyle)}"><img alt="${esc(txt)}" src="${sample.url}" width="${sample.width}" height="${sample.height}" draggable="false"></div>`;
    }
    if (['Bubble', 'Balloon', 'DynamicBubble'].includes(ty)) {
      const geom=bubbleGeometry(obj);
      if (hasImg) {
        // 回声 Bubble.load_image 只缩放底图（int(原图*scale)），mt_pos/ht_pos 与字号保持绝对像素（不随 scale 缩放）；
        // 文字画在缩放后底图表面内，超出底图边界的字形按 Echo 语义裁掉。
        const sc = Math.max(0.001, geom?.imageScale ?? (Number(a.scale)||1));
        const rec = MW.Stage?.compositeTools?.getImage?.(path);
        const iw = rec?.img?.naturalWidth || 0, ih = rec?.img?.naturalHeight || 0;
        if (ty === 'DynamicBubble' && geom?.isDynamic && geom?.mtEnd && iw && ih) {
          const lay = MW.Stage?.dynamicSample?.(geom, bubbleSampleLines(geom), iw, ih);
          if (lay) {
            const textHTML = bubbleTestTextHTML(obj, {geom, headerPos:{x:lay.headerX, y:lay.headerY}});
            return `<div class="cv-bubble-preview cv-bubble-dyn" style="width:${lay.W}px;height:${lay.H}px"><canvas class="cv-dyn-bg" width="${lay.W}" height="${lay.H}" data-dyn-bg="${esc(path)}" data-dyn-lay="${esc(JSON.stringify(lay))}"></canvas>${textHTML}</div>`;
          }
        }
        if (iw && ih) {
          const sw=Math.max(1,Math.trunc(iw*sc)), sh=Math.max(1,Math.trunc(ih*sc));
          return `<div class="cv-bubble-preview" style="width:${sw}px;height:${sh}px">${MW.imgAttrs(path, '', `draggable="false" style="position:absolute;left:0;top:0;width:${sw}px;height:${sh}px"`)}${bubbleTestTextHTML(obj, {geom})}</div>`;
        }
        return `<div class="cv-bubble-preview cv-unclipped" style="width:0;height:0">${MW.imgAttrs(path, '', `draggable="false" style="position:absolute;left:0;top:0;transform:scale(${sc});transform-origin:0 0"`)}${bubbleTestTextHTML(obj, {geom})}</div>`;
      }
      if(geom&&geom.shape!=='none'&&!geom.image){
        return `<div style="position:relative;width:${geom.w}px;height:${geom.h}px"><canvas data-native-bubble="${esc(JSON.stringify(geom))}"></canvas></div>`;
      }
      // 回声 Bubble(filepath=None/'empty'/内置色键)：全透明 1920×1080 底，只绘制测试文本。
      return `<div class="cv-bubble-preview cv-bubble-empty" style="width:${W}px;height:${H}px">${bubbleTestTextHTML(obj, {geom})}</div>`;
    }
    if (ty === 'ChatWindow') {
      if (hasImg) return MW.imgAttrs(path, '', 'draggable="false"');
      return `<div class="cv-demo-bubble">测试气泡文本<br>Test Bubble</div>`;
    }
    if (ty === 'PosGrid') {
      const p = Array.isArray(a.pos) ? a.pos : [0, 0];
      const e = Array.isArray(a.end) ? a.end : [p[0] + 200, p[1] + 200];
      const xs = Math.max(1, Number(a.x_step) || 1), ys = Math.max(1, Number(a.y_step) || 1);
      let lines = '';
      for (let x = p[0]; x <= e[0]; x += Math.max(1, xs) * 20) lines += `<line x1="${x}" y1="${p[1]}" x2="${x}" y2="${e[1]}" />`;
      for (let y = p[1]; y <= e[1]; y += Math.max(1, ys) * 20) lines += `<line x1="${p[0]}" y1="${y}" x2="${e[0]}" y2="${y}" />`;
      return `<svg class="cv-svg" width="1" height="1" style="overflow:visible"><g stroke="#ddaa00" stroke-width="1">${lines}</g><rect x="${p[0]}" y="${p[1]}" width="${e[0] - p[0]}" height="${e[1] - p[1]}" fill="none" stroke="#ddaa00"/></svg>`;
    }
    if (ty === 'BezierCurve') {
      const anchors = Array.isArray(a.anchor) ? a.anchor : [];
      const left = Array.isArray(a.control_left) ? a.control_left : [];
      const right = Array.isArray(a.control_right) ? a.control_right : [];
      let d = '';
      anchors.forEach((an, i) => {
        if (!Array.isArray(an) || an.length < 2) return;
        const c1 = Array.isArray(right[i]) ? [an[0] + right[i][0], an[1] + right[i][1]] : an;
        const nxt = anchors[i + 1] || an;
        const c2 = Array.isArray(left[i + 1]) ? [nxt[0] + left[i + 1][0], nxt[1] + left[i + 1][1]] : nxt;
        d += (i === 0 ? `M ${an[0]} ${an[1]} ` : '') + `C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${nxt[0]} ${nxt[1]} `;
      });
      return `<svg class="cv-svg" width="1" height="1" style="overflow:visible"><path d="${d}" fill="none" stroke="#00aaaa" stroke-width="2"/>${anchors.map((an) => Array.isArray(an) ? `<circle cx="${an[0]}" cy="${an[1]}" r="4" fill="#00aaaa"/>` : '').join('')}</svg>`;
    }
    if (ty === 'FreePos' || ty === 'Pos') {
      const p = Array.isArray(a.pos) ? a.pos : [0, 0];
      return `<div class="cv-cross" style="left:${p[0]}px;top:${p[1]}px"></div>`;
    }
    if (ty === 'Audio' || ty === 'BGM') {
      return `<div class="cv-demo-audio">${icon(ty === 'BGM' ? 'music' : 'volume')}<span>${esc(obj.name)}</span></div>`;
    }
    if (hasImg) return MW.imgAttrs(path, '', 'draggable="false"');
    return `<div class="ph">${icon((TYPE_META[ty] || {}).icon || 'layers')}</div>`;
  }
  function canvasObjBox(obj, extra = '', cls = '') {
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    const pos = vec(positioned(obj)?.args.pos)||[0,0];
    const scale = obj.args.scale != null ? Number(obj.args.scale) : 1;
    const isText = ['Text', 'RichText', 'StrokeText', 'HPLabel'].includes(obj.type);
    const isAbs = ['Pos', 'FreePos', 'PosGrid', 'BezierCurve'].includes(obj.type);
    const srcLow = String(obj.args?.filepath || obj.args?.image || '').trim().toLowerCase();
    const isEchoEmptyBg = obj.type === 'Background' && (!srcLow || ECHO_EMPTY_KEYS.has(srcLow) || !!ECHO_BG_SOLID[srcLow]);
    // 回声 Background(empty/黑色/白色等) 固定 1920×1080、scale=1；普通背景按 pos/scale 排布。
    const left = isText ? W / 2 : isAbs ? 0 : isEchoEmptyBg ? (Array.isArray(pos) ? pos[0] : 0) : pos[0];
    const top = isText ? H / 2 : isAbs ? 0 : isEchoEmptyBg ? (Array.isArray(pos) ? pos[1] : 0) : pos[1];
    const tf = isText ? 'translate(-50%,-50%) scale(' + scale + ')' : isAbs ? 'none' : `scale(${isEchoEmptyBg ? 1 : scale})`;
    const anchor = obj.type === 'Animation' && obj.args.anchor === 'bottom' ? ' translate(-50%,-100%)' : '';
    // 回声透明底气泡：媒体尺寸就是舞台 1920×1080，scale 固定 1。
    const geometry = bubbleGeometry(obj);
    const isEchoEmptyBubble = geometry?.shape === 'none' && !geometry.image;
    const bubbleBlankTf = geometry ? 'none' : tf;
    return `<div class="cv-obj ${cls} ${isText ? 'textish' : ''} ${isEchoEmptyBubble ? 'bubble-empty' : ''}"${extra} style="left:${left}px;top:${top}px;transform:${bubbleBlankTf}${anchor}">
        ${previewContent(obj)}
        ${isAbs ? '' : '<i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i>'}
      </div>`;
  }
  function canvasHTML() {
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    const obj = canvasTarget();
    const fixed = fixedMedia();
    const t = activeTab();
    const scale = obj && obj.args.scale != null ? Number(obj.args.scale) : 1;
    const isCharPage = !!(t && t.kind === 'char' && S.selDiff);
    // 固定预览层：回声 MDFPreviewCanvas.update_empty_canvas，先绘在底层，当前选中媒体叠在其上
    const fixedLayers = fixed.map((fm) => canvasObjBox(fm, ` data-fixed-preview="${esc(fm.name)}"`, 'cv-fixed'));
    const box = obj ? canvasObjBox(obj, isCharPage ? ' data-echo-layer="Am1"' : '') : '';
    // 角色页：官方 CTBPreviewCanvas 会叠一层默认气泡
    let bubbleBox = '';
    if (isCharPage) {
      const row = charsRows().find((r) => r.Name === t.name && (r.Subtype || 'default') === S.selDiff.diff);
      const rawBubble = row && row.Bubble && row.Bubble !== 'NA' ? String(row.Bubble) : '';
      // 回声角色表 Bubble 可写 'ChatWindow:key'，预览取 ':' 前的媒体名。
      const bm = rawBubble ? S.media.find((m) => m.name === rawBubble.split(':')[0]) : null;
      if (bm) {
        const bp=vec(positioned(bm).args.pos)||[0,0];
        const bs = bm.args.scale != null ? Number(bm.args.scale) : 1;
        bubbleBox = `<div class="cv-obj en-char-bubble" data-echo-layer="Bb" style="left:${bp[0]}px;top:${bp[1]}px;transform:${bubbleGeometry(bm)?'none':`scale(${bs})`}">
          ${previewContent(bm)}<i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i></div>`;
      }
    }
    // 回声 CTBPreviewCanvas.preview：按 config.zorder 逐层绘制 Am1（立绘）与 Bb（默认气泡），
    // 不是固定「气泡在下、立绘在上」。普通模式与后续模式共用 EchoOrder。
    const previewOrder = isCharPage ? (MW.EchoOrder?.previewLayers ? MW.EchoOrder.previewLayers(MW.S.doc) : ['char', 'bubble']) : [];
    const stageLayers = [...fixedLayers];
    if (isCharPage) {
      for (const kind of previewOrder) {
        if (kind === 'char' && box) stageLayers.push(box);
        else if (kind === 'bubble' && bubbleBox) stageLayers.push(bubbleBox);
      }
    } else if (box) stageLayers.push(box);
    const isAudioObj = !!(obj && (obj.type === 'Audio' || obj.type === 'BGM'));
    if (isAudioObj) {
      const playingThis = !!(previewAudio && !previewAudio.paused && !previewAudio.ended);
      const srcPath = String(obj.args?.filepath || obj.args?.audio || '（未设置文件）');
      const vol = obj.args?.volume != null ? obj.args.volume : 1;
      const loopTxt = obj.type === 'BGM' ? (obj.args?.loop !== false ? ' · 循环播放' : ' · 单次播放') : '';
      return `<div class="en-canvas ${S.canvasFull ? 'full' : ''}" id="enCanvas">
        <div class="cv-viewport" id="cvViewport">
          <div class="cv-audio-panel">
            <div class="cv-audio-ico">${icon(obj.type === 'BGM' ? 'music' : 'volume')}</div>
            <div class="cv-audio-name" title="${esc(obj.name)}">${esc(obj.name)}</div>
            <div class="cv-audio-meta" title="${esc(srcPath)}">${esc(srcPath)}</div>
            <div class="cv-audio-meta">${obj.type === 'BGM' ? '背景音乐' : '音效'} · 音量 ${esc(String(vol))}${loopTxt}</div>
            <div class="cv-audio-actions">
              <button type="button" class="primary" data-act="preview">${icon('play')}试听</button>
              <button type="button" data-act="stopPreview">${icon('pause')}${playingThis ? '停止' : '静音/停止'}</button>
            </div>
          </div>
        </div>
        <div class="cv-hint">${fixedLayers.length ? `已固定预览 · Ctrl+Q 解除 · ` : ''}双击左侧音频卡片也可快速试听 · 再双击停止所有播放</div>
        <div class="cv-zoom">${obj.type === 'BGM' ? 'BGM' : 'SFX'}</div>
      </div>`;
    }
    const emptyMsg = isCharPage ? '该差分暂未绑定立绘或气泡' : '选一个材料后在此预览';
    const hint = (obj || fixedLayers.length)
      ? `${S.pickPos && obj ? '在画布上点一下设置位置（Esc 取消）' : fixedLayers.length ? '已固定预览 · Ctrl+Q 解除' : '拖彩色点调位置 · Ctrl+E 固定预览'} · Tab 全屏${S.canvasFull ? '（再按退出）' : ''}`
      : '1920×1080 舞台';
    return `<div class="en-canvas ${S.pickPos ? 'picking' : ''} ${S.canvasFull ? 'full' : ''}" id="enCanvas">
      <div class="cv-viewport" id="cvViewport">
        <div class="cv-inner" id="cvInner" style="width:${W}px;height:${H}px">
          <div class="cv-grid"></div>
          ${stageLayers.join('\n          ')}
          ${ipwHTML(obj)}
        </div>
        ${obj || bubbleBox || fixedLayers.length ? '' : `<div class="cv-empty">${emptyMsg}</div>`}
      </div>
      <div class="cv-hint">${hint}</div>
      <div class="cv-zoom">${W}×${H}${obj ? ` · ${Math.round(scale * 100)}%` : ''}</div>
      ${obj && ipwDots(obj).length ? `<div class="ipw-legend">${ipwDots(obj).filter((d, i, arr) => arr.findIndex((x) => x.color === d.color) === i).map((d) => `<span><i style="background:${IPW_COLORS[d.color]}"></i>${IPW_HELP[d.color]}</span>`).join('')}</div>` : ''}
    </div>`;
  }

  /* 媒体画布“适配画布大小”：PR“设为缩放大小” / AE“适应复合”语义。
     contain 等比缩放公式：Math.min(W / iw, H / ih)，缩放后居中；旧 height + bottom 锚点模式按底部中心/居中适配。
     cover（“填充画布大小”）等比缩放到铺满画布并居中，超出部分裁切。
     数学实现在 domain/canvas-fit.js。适配前的 pos/scale 只记在会话状态 S.fitRestore，不写工程；撤销后清空。 */
  function fitSnapshot(obj) {
    const a = obj.args || {};
    const defaults = MEDIA_DEFAULTS[obj.type] || [];
    const defVal = (key) => (defaults.find(([k]) => k === key) || [])[1];
    const defPos = defVal('pos');
    const defScale = defVal('scale');
    const pos = Array.isArray(a.pos) && a.pos.length >= 2
      ? a.pos.slice(0, 2).map(Number)
      : (Array.isArray(defPos) ? defPos.slice() : [0, 0]);
    const scale = a.scale != null && Number.isFinite(Number(a.scale))
      ? Number(a.scale)
      : (Number.isFinite(Number(defScale)) ? Number(defScale) : 1);
    return { pos, scale };
  }
  function clearFitRestore() {
    S.fitRestore = {};
    if (S.menu) {
      S.menu = null;
      if (root && S.ready && MW.S.mode === 'normal') render();
    }
  }
  function bindFitUndoGuard() {
    if (typeof MW.undo !== 'function' || MW.undo.__mwFitGuard) return;
    const orig = MW.undo;
    const wrapped = function () {
      const before = MW.S.undo ? MW.S.undo.length : 0;
      const result = orig.apply(this, arguments);
      const after = MW.S.undo ? MW.S.undo.length : 0;
      if (after < before) clearFitRestore();
      return result;
    };
    wrapped.__mwFitGuard = true;
    MW.undo = wrapped;
  }
  async function fitCanvasObject(mode = 'contain') {
    const coverMode = mode === 'cover';
    const fitLabel = coverMode ? '填充画布大小' : '适配画布大小';
    const doneLabel = coverMode ? '已填充画布大小' : '已适配画布大小';
    const obj = canvasTarget();
    if (!obj) return;
    const a = obj.args || {};
    const ty = obj.type;
    const fitTypes = ['Animation', 'Sprite', 'Background', 'Bubble', 'Balloon', 'DynamicBubble'];
    if (!fitTypes.includes(ty)) return MW.toast('当前对象不是可适配的图片','warn');
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    const source = String(a.filepath || a.image || '').trim();
    const low = source.toLowerCase();
    const stageSized = ['Bubble', 'Balloon', 'DynamicBubble', 'Background'].includes(ty)
      && (!source || MW.isBuiltinMedia?.(source) || /^bg:/i.test(source));
    const commit = (patch) => {
      const prev = fitSnapshot(obj);
      const ok = patchMedia(obj.name, patch, fitLabel);
      if (ok) S.fitRestore[obj.name] = prev;
      return ok;
    };
    if (stageSized) {
      if (commit({ pos: [0, 0], scale: 1 })) MW.toast(doneLabel,'ok',1400);
      return;
    }
    let iw = 0, ih = 0;
    const shown = root && root.querySelector('#cvInner .cv-obj:not(.cv-fixed) img');
    if (shown && shown.naturalWidth > 0 && shown.naturalHeight > 0) {
      iw = shown.naturalWidth; ih = shown.naturalHeight;
    }
    if ((!iw || !ih) && source && !MW.isBuiltinMedia?.(source)) {
      const rec = MW.Stage?.compositeTools?.getImage?.(source);
      if (rec?.img?.naturalWidth) { iw = rec.img.naturalWidth; ih = rec.img.naturalHeight; }
    }
    if ((!iw || !ih) && source && !MW.isBuiltinMedia?.(source)) {
      const loaded = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve([img.naturalWidth || 0, img.naturalHeight || 0]);
        img.onerror = () => resolve(null);
        const shownPath = displayImage(source, S.selDiff) || source;
        img.src = MW.assetURL?.(shownPath) || shownPath;
      });
      if (loaded) { iw = loaded[0]; ih = loaded[1]; }
    }
    if (!(iw > 0 && ih > 0)) {
      if (ty === 'Background' && (ECHO_BG_SOLID[low] || ECHO_EMPTY_KEYS.has(low))) {
        if (commit({ pos: [0, 0], scale: 1 })) MW.toast(doneLabel,'ok',1400);
        return;
      }
      return MW.toast('找不到图片尺寸，无法适配画布','warn');
    }
    let fit;
    if (coverMode) fit = CanvasFit.cover(W, H, iw, ih);
    else if (CanvasFit.usesHeightAnchor(a, ty)) fit = CanvasFit.heightAnchor(W, H, a.height, iw, ih);
    else fit = CanvasFit.contain(W, H, iw, ih);
    if (commit({ pos: fit.pos, scale: fit.scale })) MW.toast(doneLabel,'ok',1400);
  }
  async function restoreFitCanvas() {
    const obj = canvasTarget();
    if (!obj) return;
    const saved = S.fitRestore[obj.name];
    if (!saved) return MW.toast('没有可恢复的适配前位置','warn');
    const patch = {};
    if (Array.isArray(saved.pos)) patch.pos = saved.pos.slice(0, 2);
    if (saved.scale != null) patch.scale = saved.scale;
    if (!Object.keys(patch).length) return;
    if (patchMedia(obj.name, patch, '恢复适配前位置')) {
      delete S.fitRestore[obj.name];
      MW.toast('已恢复适配前位置','ok',1400);
    }
  }


  /* ---------------- 底部：变体条 ---------------- */
  function footerHTML(t) {
    if (t.type === 'Video') return videoFooterHTML();
    if (t.kind === 'char') {
      // 对标回声工坊：底部只保留【角色差分】（新增差分）；插入/复制/删除等都在右键菜单。
      return `<footer class="en-actions en-newbar en-diffbar">
        <button class="variant" data-act="newDiff" title="角色差分：新增一个立绘 / 气泡 / 语音差分">${icon('user')}角色差分</button>
      </footer>`;
    }
    // 音频页底部：保留【音效】【背景音乐】两个新增入口 + 音效魔术师；删除/复制走右键菜单。
    if (t.type === 'Audio') {
      const list = NEW_BUTTONS.Audio || [{ t: 'Audio', n: '音效' }, { t: 'BGM', n: '背景音乐' }];
      return `<footer class="en-actions en-newbar">
        ${list.map((v) => `<button class="variant" data-newmedia="${v.t}" data-name="${esc(v.n)}"
          title="${v.t==='Spine'?'导入骨骼、图集和贴图，选择动作差分':'左键选择本机文件导入；右键从文件批量新增'}">${icon(v.t==='Spine'?'layers':(TYPE_META[v.t] || {}).icon || 'plus')}${esc(v.n)}</button>`).join('')}
        <button class="variant primary" data-act="openSoundStudio" title="打开音效魔术师，按对白范围设置变声与节奏音">${icon('sliders-horizontal')}音效魔术师</button>
        <span class="sp"></span>
        <span class="status">${S.sel ? '已选：' + esc(S.sel.name) : '未选音频'}</span>
      </footer>`;
    }
    const list = NEW_BUTTONS[t.type] || [];
    return `<footer class="en-actions en-newbar">
      ${list.length ? list.map((v) => `<button class="variant" data-newmedia="${v.t}" data-name="${esc(v.n)}"
        title="${v.t==='Spine'?'导入骨骼、图集和贴图，选择动作差分':v.t==='Live2D'?'导入 Cubism .model3.json / .moc3 及贴图（PurismCore 开源驱动）':'左键选择本机文件导入；右键从文件批量新增'}">${icon((v.t==='Spine'||v.t==='Live2D')?'layers':(TYPE_META[v.t] || {}).icon || 'plus')}${esc(v.n)}</button>`).join('') : '<span class="en-newlabel">新增</span>'}
      <span class="sp"></span>
      ${t.type==='Animation'&&MW.Spine.is(S.sel?.args.filepath)?'<button class="btn small" data-sp-edit>切换差分</button>':''}
      ${t.type==='Animation'&&MW.Live2D?.is(S.sel?.args.filepath)?'<button class="btn small" data-l2d-edit>切换差分/参数</button>':''}
      <span class="status">${S.sel ? '已选：' + esc(S.sel.name) : '未选材料'}</span>
    </footer>`;
  }

  /* ---------------- 交互绑定 ---------------- */
  function bind() {
    root.querySelectorAll('[data-open]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.open;
        if (id.indexOf('media-') === 0) openTab({ id, kind: 'media', type: id.slice(6) });
        else if (id.indexOf('char-') === 0) openTab({ id, kind: 'char', name: id.slice(5) });
        else if (id.indexOf('script-') === 0) openEpisode(id.slice(7));
      };
      if (b.classList.contains('en-file') && b.dataset.scriptFile) {
        b.oncontextmenu = (e) => {
          e.preventDefault(); e.stopPropagation();
          openEpisodeMenu(e, b.dataset.scriptFile);
        };
      }
    });
    root.querySelectorAll('[data-fold]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.fold;
        S.fold[k] = !S.fold[k];
        render();
      };
    });
    root.querySelectorAll('[data-gfold]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.gfold;
        S.groupFold[k] = !S.groupFold[k];
        render();
      };
    });
    const tabMemo = S._tabMemo || (S._tabMemo = new Map());
    root.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = (e) => {
        if (e.target.closest('[data-close]')) return;
        if (S.active) tabMemo.set(S.active, { selName: S.sel?.name || '', selDiff: S.selDiff ? { ...S.selDiff } : null, multi: [...(S.multi || [])] });
        const nextId = b.dataset.tab;
        S.active = nextId; S.menu = null;
        const memo = tabMemo.get(nextId);
        const tab = S.tabs.find((x) => x.id === nextId);
        if (memo && tab?.kind === 'media') {
          S.sel = S.media.find((m) => m.name === memo.selName) || mediaOf(tab)[0] || null;
          S.multi = (memo.multi || []).filter((n) => S.media.some((m) => m.name === n));
          S.selDiff = null;
        } else if (memo && tab?.kind === 'char') {
          S.selDiff = memo.selDiff && diffsOf(tab.name).includes(memo.selDiff.diff) ? memo.selDiff : null;
          S.sel = null;
        } else if (tab?.kind === 'media') {
          S.sel = mediaOf(tab)[0] || null; S.selDiff = null;
        } else {
          S.sel = null; S.selDiff = null;
        }
        render();
      };
      b.addEventListener('auxclick', (e) => {
        if (e.button === 1) { e.preventDefault(); e.stopPropagation(); closeTab(b.dataset.tab); }
      });
      b.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation();
        openTabMenu(e, b.dataset.tab);
      };
    });
    root.querySelectorAll('.en-type[data-open^="media-"]').forEach((b) => {
      b.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation();
        const typeKey = b.dataset.open.slice(6);
        const ed = EDITORS.find((x) => x.key === typeKey);
        const news = (NEW_BUTTONS[typeKey] || []).map((v) => ({
          label: `新增${v.n}`, icon: 'plus',
          action: () => {
            openTab({ id: 'media-' + typeKey, kind: 'media', type: typeKey });
            const btn = root.querySelector(`[data-newmedia="${v.t}"]`);
            if (btn) btn.click();
          },
        }));
        MW.showContext(e.clientX, e.clientY, [
          { label: `打开「${ed?.label || typeKey}」`, icon: ed?.icon || 'layers', action: () => openTab({ id: 'media-' + typeKey, kind: 'media', type: typeKey }) },
          ...(news.length ? [{ sep: true }, ...news] : []),
        ]);
      };
    });
    root.querySelectorAll('.en-char[data-open^="char-"]').forEach((b) => {
      b.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation();
        const cname = b.dataset.open.slice(5);
        MW.showContext(e.clientX, e.clientY, [
          { label: `打开角色「${cname}」`, icon: 'user', action: () => openTab({ id: 'char-' + cname, kind: 'char', name: cname }) },
          { label: '新增角色差分', icon: 'plus', action: () => { openTab({ id: 'char-' + cname, kind: 'char', name: cname }); void act('newDiff'); } },
          { label: '跨角色总表', icon: 'list-checks', action: () => batchCharacters(null) },
          { sep: true },
          { label: '删除角色', icon: 'trash', danger: true, action: () => { openTab({ id: 'char-' + cname, kind: 'char', name: cname }); void act('delChar'); } },
        ]);
      };
    });
    root.querySelectorAll('.en-grid-wrap').forEach((gw) => {
      gw.oncontextmenu = (e) => {
        if (e.target.closest('.en-card, .en-video-card')) return;
        const t = activeTab();
        if (!t || t.kind !== 'media') return;
        e.preventDefault(); e.stopPropagation();
        MW.showContext(e.clientX, e.clientY, [
          { label: '按名称排序', icon: 'filter', action: () => act('sortByName') },
          { label: '按类型排序', icon: 'filter', action: () => act('sortByType') },
          { label: '按标签色排序', icon: 'filter', action: () => act('sortByLabel') },
          { sep: true },
          { label: '刷新媒体库', icon: 'refresh', action: () => act('reload') },
          { label: '新开媒体页签', icon: 'plus', action: () => act('newTab') },
        ]);
      };
    });
    root.querySelectorAll('[data-close]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); closeTab(b.dataset.close); };
    });
    root.querySelectorAll('[data-card]').forEach((b) => {
      const i = Number(b.dataset.card);
      const t = activeTab();
      b.onclick = (e) => {
        const list = mediaOf(t);
        const picked = list[i] || null;
        // 官方容器多选：Ctrl/⌘ 加减选，Shift 连选
        if ((e.ctrlKey || e.metaKey) && picked) {
          const ix = S.multi.indexOf(picked.name);
          if (ix >= 0) S.multi.splice(ix, 1); else S.multi.push(picked.name);
          S.sel = picked; S.selDiff = null; render();
          return;
        }
        if (e.shiftKey && picked && S.multi.length) {
          const names = list.map((m) => m.name);
          const start = names.indexOf(S.multi[S.multi.length - 1]);
          const end = names.indexOf(picked.name);
          if (start >= 0 && end >= 0) {
            S.multi = names.slice(Math.min(start, end), Math.max(start, end) + 1);
          }
          S.sel = picked; render();
          return;
        }
        S.multi = picked ? [picked.name] : [];
        S.sel = picked; S.selDiff = null; S.pickPos = false;
        if (S.swapFrom && S.swapFrom !== S.sel) doSwap(S.swapFrom, S.sel);
        render();
      };
      // 双击媒体库卡片=预览试听/预览画面，不往剧本里插入任何行；再双击停止当前所有播放。
      b.ondblclick = () => {
        if (mediaPreviewActive()) { stopAllPlayback(); MW.toast('已停止所有播放', 'ok', 1400); return; }
        const m = mediaOf(t)[i] || null;
        S.sel = m; S.selDiff = null;
        if (m && (m.type === 'Audio' || m.type === 'BGM')) { render(); previewSound(); return; }
        render();
      };
      b.oncontextmenu = (e) => { e.preventDefault(); S.sel = mediaOf(t)[i] || null; openCardMenu(e); };
    });
    bindDiffCards(root);
    bindVideo();
    root.querySelectorAll('[data-edit]').forEach((b) => {
      b.onclick = () => {
        const action = b.dataset.edit;
        if (INLINE_VALUE_ACT(action)) {
          const row = b.closest('.en-row');
          const val = row && row.querySelector('.val[data-val-act]');
          if (val) { startInlineValueEdit(val, action); return; }
        }
        editAction(action);
      };
    });
    root.querySelectorAll('.en-row .val[data-val-act], .en-row .val[data-copy-val]').forEach((vEl) => {
      vEl.onclick = (e) => {
        if ((e.altKey || !vEl.dataset.valAct) && vEl.dataset.copyVal !== undefined) {
          copyText(vEl.dataset.copyVal);
          return;
        }
        if (vEl.dataset.valAct) {
          if (INLINE_VALUE_ACT(vEl.dataset.valAct)) startInlineValueEdit(vEl, vEl.dataset.valAct);
          else editAction(vEl.dataset.valAct);
        }
      };
    });
    root.querySelectorAll('[data-set]').forEach((sel) => {
      sel.onchange = () => {
        const tC = activeTab();
        if (tC && tC.kind === 'char' && sel.dataset.kind === 'charmedia') {
          const d = S.selDiff ? S.selDiff.diff : 'default';
          setCharMedia(tC.name, d, sel.dataset.set, sel.value);
          render();
          return;
        }
        const m = S.sel;
        if (!m) return;
        const k = sel.dataset.set;
        let v = sel.value;
        if (sel.dataset.kind === 'bool') v = v === 'true';
        else if (sel.dataset.kind === 'num') v = Number(v);
        else if (sel.dataset.kind === 'ref') v = v ? v : null;
        if (sel.dataset.kind === 'charmedia') {
          const t = activeTab();
          if (!t || t.kind !== 'char') return;
          const d = S.selDiff ? S.selDiff.diff : 'default';
          setCharMedia(t.name, d, k, v);
          render();
          return;
        }
        if (JSON.stringify(m.args[k]) === JSON.stringify(v)) return;
        patchMedia(m.name, { [k]: v }, '设置' + k);
        render();
      };
    });
    /* 混合选项：下拉框切换面板 + 多重描边/投影/外发光/混合模式编辑 */
    root.querySelectorAll('[data-mix-panel]').forEach((sel) => {
      sel.onchange = () => {
        const m = S.sel; if (!m) return;
        S.mixPanel[m.name] = sel.value;
        render();
      };
    });
    const mixPatch = (patch, label) => {
      const m = S.sel; if (!m) return;
      patchMedia(m.name, patch, label || '修改混合选项');
      render();
    };
    root.querySelectorAll('[data-mix-stroke-color]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        const strokes = fxStrokesOf(m.args), i = Number(el.dataset.mixStrokeColor);
        if (!strokes[i]) return;
        const hex = el.value.replace('#', ''), rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        strokes[i][0] = rgb.concat([strokes[i][0][3] == null ? 255 : strokes[i][0][3]]);
        mixPatch({ fx_strokes: strokes }, '设置描边颜色');
      };
    });
    const mixStrokeNum = (attr, idx) => {
      root.querySelectorAll(`[${attr}]`).forEach((el) => {
        el.onchange = () => {
          const m = S.sel; if (!m) return;
          const strokes = fxStrokesOf(m.args), i = Number(el.getAttribute(attr));
          if (!strokes[i]) return;
          const n = Number(el.value);
          if (!Number.isFinite(n)) { render(); return; }
          strokes[i][idx] = idx === 1 ? Math.max(0, Math.min(128, n)) : Math.max(0, Math.min(100, n));
          mixPatch({ fx_strokes: strokes }, '调整多重描边');
        };
      });
    };
    mixStrokeNum('data-mix-stroke-width', 1);
    mixStrokeNum('data-mix-stroke-opacity', 3);
    root.querySelectorAll('[data-mix-stroke-proj]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        const strokes = fxStrokesOf(m.args), i = Number(el.dataset.mixStrokeProj);
        if (!strokes[i]) return;
        strokes[i][2] = el.value;
        mixPatch({ fx_strokes: strokes }, '调整描边方向');
      };
    });
    root.querySelectorAll('[data-mix-stroke-del]').forEach((b) => {
      b.onclick = () => {
        const m = S.sel; if (!m) return;
        const strokes = fxStrokesOf(m.args), i = Number(b.dataset.mixStrokeDel);
        strokes.splice(i, 1);
        mixPatch({ fx_strokes: strokes.length ? strokes : null }, '删除描边');
      };
    });
    root.querySelectorAll('[data-mix-stroke-add]').forEach((b) => {
      b.onclick = () => {
        const m = S.sel; if (!m) return;
        const a = m.args || {}, strokes = fxStrokesOf(a);
        if (strokes.length >= 8) return MW.toast('最多叠加 8 层描边', 'warn');
        const col = fxRgba(a.edge_color, [255, 255, 255, 255]);
        strokes.push([col, Math.max(2, Number(a.edge_width) || 4), 'C', 100]);
        mixPatch({ fx_strokes: strokes }, '添加描边');
      };
    });
    root.querySelectorAll('[data-mix-reset]').forEach((b) => {
      b.onclick = () => {
        const m = S.sel; if (!m) return;
        mixPatch({ fx_strokes: null, fx_shadow: null, fx_glow: null, fx_blend: null, fx_opacity: null }, '重置混合选项');
      };
    });
    root.querySelectorAll('[data-mix-shadow-toggle]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        mixPatch({ fx_shadow: el.checked ? [[0, 0, 0, 180], 4, 4, 6, 100] : null }, '切换投影');
      };
    });
    root.querySelectorAll('[data-mix-shadow-color]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        const cur = Array.isArray(m.args.fx_shadow) ? [...m.args.fx_shadow] : [[0, 0, 0, 180], 4, 4, 6, 100];
        const hex = el.value.replace('#', ''), rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        cur[0] = rgb.concat([fxRgba(cur[0], [0, 0, 0, 180])[3]]);
        mixPatch({ fx_shadow: cur }, '设置投影颜色');
      };
    });
    root.querySelectorAll('[data-mix-shadow]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        const cur = Array.isArray(m.args.fx_shadow) ? [...m.args.fx_shadow] : [[0, 0, 0, 180], 4, 4, 6, 100];
        const n = Number(el.value);
        if (!Number.isFinite(n)) { render(); return; }
        const idx = Number(el.dataset.mixShadow);
        cur[idx] = idx === 3 ? Math.max(0, Math.min(128, n)) : idx === 4 ? Math.max(0, Math.min(100, n)) : n;
        mixPatch({ fx_shadow: cur }, '调整投影');
      };
    });
    root.querySelectorAll('[data-mix-glow-toggle]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        mixPatch({ fx_glow: el.checked ? [[255, 255, 255, 200], 8, 100] : null }, '切换外发光');
      };
    });
    root.querySelectorAll('[data-mix-glow-color]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        const cur = Array.isArray(m.args.fx_glow) ? [...m.args.fx_glow] : [[255, 255, 255, 200], 8, 100];
        const hex = el.value.replace('#', ''), rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        cur[0] = rgb.concat([fxRgba(cur[0], [255, 255, 255, 200])[3]]);
        mixPatch({ fx_glow: cur }, '设置发光颜色');
      };
    });
    root.querySelectorAll('[data-mix-glow]').forEach((el) => {
      el.onchange = () => {
        const m = S.sel; if (!m) return;
        const cur = Array.isArray(m.args.fx_glow) ? [...m.args.fx_glow] : [[255, 255, 255, 200], 8, 100];
        const n = Number(el.value);
        if (!Number.isFinite(n)) { render(); return; }
        const idx = Number(el.dataset.mixGlow);
        cur[idx] = idx === 1 ? Math.max(0, Math.min(128, n)) : Math.max(0, Math.min(100, n));
        mixPatch({ fx_glow: cur }, '调整外发光');
      };
    });
    root.querySelectorAll('[data-mix-blend]').forEach((el) => {
      el.onchange = () => mixPatch({ fx_blend: el.value }, '设置混合模式');
    });
    root.querySelectorAll('[data-mix-opacity]').forEach((el) => {
      el.onchange = () => {
        const n = Number(el.value);
        if (!Number.isFinite(n)) { render(); return; }
        mixPatch({ fx_opacity: Math.max(0, Math.min(100, Math.round(n))) }, '设置不透明度');
      };
    });
    root.querySelectorAll('[data-audio-magic]').forEach((sel) => {
      sel.onchange = () => {
        const am = audioMagicFor(S.sel?.name || '');
        am[sel.dataset.audioMagic] = sel.value;
        render();
      };
    });
    root.querySelectorAll('[data-step]').forEach((b) => {
      b.onclick = () => stepValue(b.dataset.step, Number(b.dataset.dir) * Number(b.dataset.by || 1));
    });
    root.querySelectorAll('[data-batch-media]').forEach(b=>b.onclick=()=>batchAdd(b.dataset.batchMedia));
    root.querySelectorAll('[data-sp-edit]').forEach(b=>b.onclick=()=>openSpine(S.sel));
    root.querySelectorAll('[data-l2d-edit]').forEach(b=>b.onclick=()=>openLive2D(S.sel));
    root.querySelectorAll('[data-newmedia]').forEach((b) => {
      if(b.dataset.newmedia==='Spine'){
        b.onclick=()=>openSpine();b.oncontextmenu=e=>{e.preventDefault();openSpine();};return;
      }
      if(b.dataset.newmedia==='Live2D'){
        b.onclick=()=>openLive2D();b.oncontextmenu=e=>{e.preventDefault();openLive2D();};return;
      }
      b.onclick = async () => {
        const type = b.dataset.newmedia;
        const meta = TYPE_META[type] || {};
        // 文件类素材：弹系统资源管理器选择本机文件并导入（回声工坊原生交互）。
        // 位置类（Pos/Grid/Curve）没有文件，仍走新建默认对象。
        const hasFile = (MEDIA_DEFAULTS[type] || []).some(([k]) => ['filepath', 'fontfile'].includes(k));
        if (hasFile) {
          // 直接弹系统资源管理器选择本机文件（浏览器版与桌面版共用同一套原生选择器）。
          const spec = filePickerSpec(type, meta.editor === 'Text' ? 'fontfile' : 'filepath');
          try {
            const paths = await MW.native.pickFiles(spec.kind, true, { title: spec.title, filter: spec.filter });
            if (paths.length) return importMediaPaths(type, paths);
            return;
          } catch (e) { return MW.toast('未能打开文件选择框：' + (e && e.message ? e.message : e), 'warn'); }
        }
        const nm = addMedia(type);
        if (!nm) return;
        const made = S.media.find((m) => m.name === nm);
        if (made) S.sel = made;
        render();
        MW.toast(`已新建「${nm}」`, 'ok', 1600);
      };
      b.oncontextmenu = (e) => { e.preventDefault(); batchAdd(b.dataset.newmedia); };
    });
    root.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); act(b.dataset.act); };
    });
    const filter = root.querySelector('#enFilter');
    if (filter) filter.onchange = () => { S.filter = filter.value; render(); };
    const search = root.querySelector('#enSearch');
    if (search) {
      search.oninput = (e) => {
        if (e.isComposing) return;
        S.q = search.value;
        const pos = [search.selectionStart, search.selectionEnd];
        render(); refocus('#enSearch', pos);
      };
      search.oncompositionend = () => {
        S.q = search.value;
        render(); refocus('#enSearch');
      };
      search.onkeydown = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') render();
        else if (e.key === 'Escape' && search.value) {
          e.preventDefault(); e.stopPropagation();
          S.q = '';
          render(); refocus('#enSearch');
        }
      };
    }
    const clearCharQ = root.querySelector('[data-clear-charq]');
    if (clearCharQ) clearCharQ.onclick = () => { S.charQ = ''; render(); refocus('#enCharQ'); };
    const cq = root.querySelector('#enCharQ');
    if (cq) {
      cq.oninput = (e) => {
        if (e.isComposing) return;
        S.charQ = cq.value;
        const pos = [cq.selectionStart, cq.selectionEnd];
        render(); refocus('#enCharQ', pos);
      };
      cq.oncompositionend = () => { S.charQ = cq.value; render(); refocus('#enCharQ'); };
      cq.onkeydown = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape' && cq.value) {
          e.preventDefault(); e.stopPropagation();
          S.charQ = ''; render(); refocus('#enCharQ');
        }
      };
    }
    // 画布
    bindCanvas();
    const activeTabEl = root.querySelector('.en-tab.active');
    if (activeTabEl && activeTabEl.scrollIntoView) activeTabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function refocus(sel, pos) {
    const el = root.querySelector(sel);
    if (el) {
      el.focus();
      const s = Array.isArray(pos) && Number.isFinite(pos[0]) ? Math.min(pos[0], el.value.length) : el.value.length;
      const e = Array.isArray(pos) && Number.isFinite(pos[1]) ? Math.min(pos[1], el.value.length) : s;
      el.setSelectionRange(s, e);
    }
  }

  function refreshCanvasOnly() {
    if (!root) return;
    const old = root.querySelector('#enCanvas');
    if (!old) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = canvasHTML();
    const fresh = tmp.firstElementChild;
    if (!fresh) return;
    old.replaceWith(fresh);
    MW.hydrateWildcardImgs?.(fresh);
    fresh.querySelectorAll('canvas[data-sp-path]').forEach(cv=>MW.SpineStudio.preview(cv,cv.dataset.spPath));
    fresh.querySelectorAll('canvas[data-l2d-path]').forEach(cv=>MW.Live2DStudio?.preview(cv,cv.dataset.l2dPath));
    fresh.querySelectorAll('canvas[data-en-prop]').forEach((cv) => {
      try { MW.Stage.propThumb(cv, cv.dataset.enProp); } catch (e) { /* 单张缩略图失败不影响画布 */ }
    });
    fresh.querySelectorAll('canvas[data-en-bg]').forEach((cv) => {
      try {
        const frame = MW.Stage.backgroundThumb(cv.dataset.enBg, cv.width, cv.height);
        cv.getContext('2d').drawImage(frame, 0, 0);
      } catch (e) { /* 忽略 */ }
    });
    if (S.ipwSel) {
      const dot = fresh.querySelector(`.ipw-dot[data-ipw="${String(S.ipwSel.id).replace(/"/g, '\\"')}"][data-p="${String(S.ipwSel.which).replace(/"/g, '\\"')}"]`);
      if (dot) dot.classList.add('selected'); else S.ipwSel = null;
    }
    bindCanvas();
  }

  let canvasResizeObserver;
  function bindCanvas() {
    canvasResizeObserver?.disconnect();
    const cv = root.querySelector('#enCanvas');
    if (!cv) return;
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      openCanvasMenu(e);
    });
    const vp = cv.querySelector('#cvViewport');
    const inner = cv.querySelector('#cvInner');
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    if (!vp || !inner) return;
    for(const cv of inner.querySelectorAll('[data-native-bubble]'))MW.Stage.paintNativeBubble(cv,JSON.parse(cv.dataset.nativeBubble));
    for(const cv of inner.querySelectorAll('canvas[data-dyn-bg]')){
      let lay=null;try{lay=JSON.parse(cv.dataset.dynLay||'null');}catch{}
      const rec=MW.Stage?.compositeTools?.getImage?.(cv.dataset.dynBg);
      if(lay&&rec?.ready&&rec.img&&MW.Stage?.paintDynamicSample)MW.Stage.paintDynamicSample(cv,rec.img,lay);
    }
    for(const layer of inner.querySelectorAll('.cv-bubble-text[data-type-plan]')){
      const b=JSON.parse(layer.dataset.typePlan),lines=[...layer.querySelectorAll(':scope > div')];
      b.text=lines.map(el=>el.textContent).join('\n');b.spans=[{text:b.text}];
      const canvas=document.createElement('canvas');
      // 外层已放在原点并应用旋转；画布只画本地的行框。
      Object.assign(b,{textX:0,textY:0,textRotate:0,w:b.fontSize*b.lineLimit,h:b.fontSize*b.lineDistance*b.lineNumEst});
      if(MW.Stage.paintBubbleSample(canvas,b)){
        canvas.setAttribute('aria-hidden','true');
        layer.querySelector('canvas')?.remove();layer.append(canvas);
      }else{
        layer.style.color=b.textColor;layer.style.fontFamily=MW.Stage.fontFamily(b.font);
        for(const line of lines)line.style.opacity='1';
      }
    }
    const fitCanvas=()=>{
      const fitted=MW.Coordinates.fit(vp.clientWidth,vp.clientHeight,W,H);
      inner.style.left=(vp.clientWidth-fitted.width)/2+'px';
      inner.style.top=(vp.clientHeight-fitted.height)/2+'px';
      inner.style.transform=`scale(${fitted.scale})`;
      // IPW 手柄/选框在画布内部，随画布缩放会缩到点不中；反缩放使其保持固定屏幕尺寸
      inner.style.setProperty('--ipw-inv-scale', String(1 / Math.max(0.05, fitted.scale)));
    };
    fitCanvas();canvasResizeObserver=new ResizeObserver(fitCanvas);canvasResizeObserver.observe(vp);
    const obj = canvasTarget();
    if (!obj) return;
    const toStage = (cx, cy) => (MW.Coordinates.fromClient(inner.getBoundingClientRect(),cx,cy,W,H)||[0,0]).map(Math.round);
    const objEl = cv.querySelector('.cv-obj:not(.cv-fixed)');
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (S.pickPos || e.altKey) {
        const key = (S.pickPos && S.pickKey) || 'pos';
        const point=toStage(e.clientX,e.clientY);
        // 未显式写 mt_pos/ht_pos 的老工程还没有手柄，首次点选也必须从舞台转为局部坐标。
        const local=['mt_pos','mt_end','ht_pos'].includes(key)&&['Bubble','Balloon','DynamicBubble'].includes(obj.type);
        const handle=ipwDots(obj).find(d=>d.fields?.includes(key))||
          (local?{mode:'point',fields:[key],offset:vec(obj.args.pos)||[0,0]}:null);
        const end=handle?.mode==='pair'&&handle.fields[1]===key;
        const patch=handle?ipwPatch(handle,end?'p2':'p1',end?handle.p1:point,end?point:handle.p2,obj):{[key]:point};
        patchMedia(obj.name, patch, '设置位置');
        S.pickPos = false; S.pickKey = 'pos';
        render();
        return;
      }
      // 官方 IPW：命中彩色交互点优先
      const dotEl = e.target.closest && e.target.closest('.ipw-dot');
      if (dotEl) {
        e.preventDefault(); e.stopPropagation();
        const id = dotEl.dataset.ipw, which = dotEl.dataset.p;
        const def = ipwDots(obj).find((x) => x.id === id);
        if (!def) return;
        const base = def.mode === 'posScale' ? ipwBoxCorner(def, which) : (which === 'p1' ? def.p1 : (def.p2 || def.p1));
        S.ipwSel = { id, which };
        cv.querySelectorAll('.ipw-dot').forEach((x) => x.classList.remove('selected'));
        dotEl.classList.add('selected');
        drag = { kind: 'ipw', name: obj.name, obj, def, which, base: base.slice(), el: dotEl, p2: (def.p2 || base).slice() };
        return;
      }
      // 清空交互点选中
      if (S.ipwSel) { S.ipwSel = null; cv.querySelectorAll('.ipw-dot.selected').forEach((x) => x.classList.remove('selected')); }
      // 绿色选取框内部也可拖动移动整张图片（不必点到图像不透明像素）
      const onBox = !!(e.target.closest && e.target.closest('.ipw-box'));
      if (!objEl || !(onBox || e.target.closest('.cv-obj:not(.cv-fixed)'))) return;
      // 官方：字体/音频类没有 pos 字段，不能整体拖动；位置类通过橙色点编辑
      if (['Text', 'RichText', 'StrokeText', 'HPLabel', 'Audio', 'BGM'].includes(obj.type)) return;
      e.preventDefault();
      const p0=vec(positioned(obj).args.pos)||[0,0];
      drag = { kind: 'obj', name: obj.name, base: p0, start:toStage(e.clientX,e.clientY), el: objEl };
      objEl.classList.add('dragging');
    });
  }
  function onDragMove(e) {
    if (!drag) return;
    if (drag.kind === 'ipw') {

      // 以舞台坐标换算（复用与 bindCanvas 一致的缩放）
      const cv = root && root.querySelector('#enCanvas');
      const vp = cv && cv.querySelector('#cvViewport');
      if (!vp) return;
      const inner=cv.querySelector('#cvInner');
      const W=(MW.S.tl&&MW.S.tl.width)||1920,H=(MW.S.tl&&MW.S.tl.height)||1080;
      const mapped=MW.Coordinates.fromClient(inner.getBoundingClientRect(),e.clientX,e.clientY,W,H);
      if(!mapped)return;
      const np=mapped.map(Math.round);
      drag.el.style.left = np[0] + 'px'; drag.el.style.top = np[1] + 'px';
      const key=drag.def.fields?.[0];
      if(drag.which==='p1'&&(key==='mt_pos'||key==='ht_pos'||key?.startsWith('ht_pos['))){
        const index=key==='mt_pos'?'main':String(Math.max(0,drag.def.listIndex||0));
        const layer=inner.querySelector(`.cv-bubble-text[data-slot="${index}"]`);
        if(layer){
          const [x,y]=MW.Coordinates.localPoint(np,drag.def.offset||[0,0]);
          layer.style.left=x+'px';layer.style.top=y+'px';
        }
      }
      drag.now = np;
      return;
    }
    const inner=root.querySelector('#cvInner');if(!inner)return;
    const mapped=MW.Coordinates.fromClient(inner.getBoundingClientRect(),e.clientX,e.clientY,(MW.S.tl&&MW.S.tl.width)||1920,(MW.S.tl&&MW.S.tl.height)||1080);
    if(!mapped)return;
    const dx=Math.round(mapped[0]-drag.start[0]),dy=Math.round(mapped[1]-drag.start[1]);
    drag.now = [drag.base[0] + dx, drag.base[1] + dy];
    drag.el.style.left = drag.now[0] + 'px';
    drag.el.style.top = drag.now[1] + 'px';
  }
  function onDragEnd() {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.el) d.el.classList.remove('dragging');
    if (d.kind === 'ipw' && d.now) {
      const p1 = d.which === 'p1' ? d.now : d.base;
      const p2 = d.which === 'p2' ? d.now : d.p2;
      const patch = d.def.mode === 'posScale'
        ? ipwBoxCornerPatch(d.def, d.which, d.now)
        : ipwPatch(d.def, d.which, p1, p2, d.obj);
      patchMedia(d.name, patch, '调整' + IPW_HELP[d.def.color]);
      return;
    }
    if (d.now) patchMedia(d.name, { pos: d.now }, '拖动位置');
  }

  /* ---------------- 右键菜单 ---------------- */
  function menuItem(label, action, opts = {}) {
    return { label, act: action, icon: opts.icon || '', kbd: opts.kbd || '', danger: !!opts.danger, action: () => act(action) };
  }
  function openTabMenu(e, tabId) {
    const idx = S.tabs.findIndex((x) => x.id === tabId);
    if (idx < 0) return;
    const hasOthers = S.tabs.length > 1;
    const hasRight = idx < S.tabs.length - 1;
    MW.showContext(e.clientX, e.clientY, [
      { label: '关闭此页签', icon: 'close', disabled: S.tabs.length <= 1, action: () => closeTab(tabId) },
      { label: '关闭其他页签', icon: 'close', disabled: !hasOthers, action: () => { S.tabs = [S.tabs[idx]]; S.active = tabId; render(); } },
      { label: '关闭右侧页签', icon: 'chevron-right', disabled: !hasRight, action: () => { S.tabs = S.tabs.slice(0, idx + 1); if (!S.tabs.some((x) => x.id === S.active)) S.active = tabId; render(); } },
      { sep: true },
      { label: '新开媒体页签', icon: 'plus', action: () => pickNewTab() },
    ]);
  }
  function openCardMenu(e) {
    const m = S.sel;
    const items = [];
    if (m) items.push(menuItem(`插入到第 ${lineOrOne()} 行后`, 'apply', { icon: 'plus' }));
    if (m && (m.type === 'Audio' || m.type === 'BGM')) items.push(menuItem('试听', 'preview', { icon: 'play' }));
    if (m) items.push(menuItem('重命名', 'rename', { icon: 'pencil-line', kbd: 'F2' }));
    if (m) items.push(menuItem('设置标色…', 'pickLabelColor', { icon: 'palette' }));
    items.push(menuItem('复制名称', 'copyName', { icon: 'copy' }));
    items.push(menuItem('复制路径', 'copyPath', { icon: 'copy' }));
    items.push(menuItem('复制语法', 'copySyntax', { icon: 'code' }));
    items.push({ sep: true });
    items.push(menuItem('复制属性', 'copyAttrs', { icon: 'copy' }));
    items.push(menuItem('粘贴属性', 'pasteAttrs', { icon: 'plus', kbd: 'Alt+V' }));
    items.push(menuItem('按名称排序', 'sortByName', { icon: 'filter' }));
    items.push(menuItem('按类型排序', 'sortByType', { icon: 'filter' }));
    items.push(menuItem('按标签色排序', 'sortByLabel', { icon: 'filter' }));
    items.push({ sep: true });
    if (m) items.push(menuItem('固定预览', 'fixPreview', { icon: 'eye', kbd: 'Ctrl+E' }));
    items.push(menuItem('解除固定预览', 'unfixPreview', { icon: 'eye-off', kbd: 'Ctrl+Q' }));
    items.push(menuItem('画布全屏', 'canvasFull', { icon: 'fullscreen', kbd: 'Tab' }));
    if (m) items.push(menuItem('复制一份', 'dupMedia', { icon: 'copy' }));
    if (m) items.push(menuItem('删除', 'deleteMedia', { icon: 'trash', kbd: 'Delete', danger: true }));
    items.push(menuItem('去专业模式', 'pro', { icon: 'settings' }));
    MW.showContext(e.clientX, e.clientY, items);
  }
  function openCanvasMenu(e) {
    const obj = canvasTarget();
    const fitTypes = ['Animation', 'Sprite', 'Background', 'Bubble', 'Balloon', 'DynamicBubble'];
    const items = [];
    if (obj && fitTypes.includes(obj.type)) {
      items.push(menuItem('适配画布大小', 'fitCanvas', { icon: 'fullscreen' }));
      items.push(menuItem('填充画布大小', 'fitCover', { icon: 'fullscreen' }));
      if (S.fitRestore[obj.name]) items.push(menuItem('恢复适配前位置', 'fitRestore', { icon: 'refresh' }));
    }
    if (items.length) items.push({ sep: true });
    if (obj) items.push(menuItem('固定预览', 'fixPreview', { icon: 'eye', kbd: 'Ctrl+E' }));
    items.push(menuItem('解除固定预览', 'unfixPreview', { icon: 'eye-off', kbd: 'Ctrl+Q' }));
    items.push(menuItem('画布全屏', 'canvasFull', { icon: 'fullscreen', kbd: 'Tab' }));
    MW.showContext(e.clientX, e.clientY, items);
  }
  function lineOrOne() { return (MW.S.selection && MW.S.selection.line) || 1; }
  function openSoundStudioWithAudio() {
    if (!MW.SoundStudio?.open) return MW.toast('音效魔术师不可用', 'warn');
    const m = S.sel && S.sel.type === 'Audio' ? S.sel : null;
    const am = audioMagicFor(m?.name || '');
    const count = String(MW.S.doc?.rgl || '').split('\n').length;
    const line = S.lineSel && S.lineSel <= count ? S.lineSel : 0;
    const opts = m && am.mode === 'beat' ? { beatName: m.name }
      : m && am.mode === 'magic' ? { beatName: m.name, fxName: am.fx } : undefined;
    MW.SoundStudio.open(line, line, null, null, opts);
  }

  /* ---------------- 动作 ---------------- */
  async function act(name) {
    const t = activeTab();
    switch (name) {
      case 'save': MW.saveProject(); break;
      case 'settings': openProjectSettings(); break;
      case 'import': MW.Dialogs && MW.Dialogs.openImport && MW.Dialogs.openImport(); break;
      case 'export': MW.Dialogs && MW.Dialogs.openExport && MW.Dialogs.openExport(); break;
      case 'exportScripts': exportScripts(); break;
      case 'relocate': openRelocateDialog(); break;
      case 'closeProj': await MW.Home.close();break;
      case 'pro': MW.setMode('pro'); break;
      case 'reload': load(); break;
      case 'newTab': pickNewTab(); break;
      case 'newChar': {
        const v = await MW.native.prompt('新角色名', '新角色', '新增角色');
        if (!v) break;
        if (charGroups().some((g) => g.name === v)) return MW.toast('同名角色已存在', 'warn');
        if (!validCharName(v)) return MW.toast('名字只能用文字/数字/空格/下划线/连字符/点', 'warn');
        addChar(v);
        const id = 'char-' + v;
        if (!S.tabs.some((x) => x.id === id)) S.tabs.push({ id, kind: 'char', name: v });
        S.active = id;
        S.selDiff = { name: v, diff: 'default' };
        S.sel = animMediaOf(v, 'default');
        render();
        MW.toast(`已新增角色「${v}」`, 'ok', 1600);
        break;
      }
      case 'newEp': newEpisode(); break;
      case 'allDiffs': batchCharacters(null);break;
      case 'batchDiff': if(t?.kind==='char')batchCharacters(t.name);break;
      case 'search': render(); break;
      case 'clear-filter': S.q = ''; S.filter = ''; render(); refocus('#enSearch'); break;
      case 'swap': toggleSwap(); break;
      case 'apply': doApply(); break;
      case 'applyDiff': doApplyDiff(); break;
      case 'preview': previewSound(); break;
      case 'stopPreview': stopAllPlayback(); render(); MW.toast('已停止试听', 'ok', 1200); break;
      case 'openSoundStudio': openSoundStudioWithAudio(); break;
      case 'openAudioMagic': openSoundStudioWithAudio(); break;
      case 'copyName': copyText(S.sel && S.sel.name); break;
      case 'copyPath': {
        const ar = (S.sel && S.sel.args) || {};
        const val = ar.filepath || ar.image || ar.fontfile || ar.eyepath || ar.mouthpath || ar.fg_path || ar.bg_path
          || (Array.isArray(ar.sub_icon) ? ar.sub_icon.join('\n') : ar.sub_icon) || '';
        copyText(String(val || ''));
        break;
      }
      case 'copySyntax': copyText(syntaxFor(S.sel)); break;
      case 'copyAttrs': copyAttributes(); break;
      case 'pasteAttrs': pasteAttributes(); break;
      case 'deleteMedia': {
        const m = S.sel;
        if (!m) return MW.toast('先选一个材料', 'warn');
        if (!await MW.native.confirm(`删除素材「${m.name}」？\n引用它的剧本行不会被自动改写。`, '删除素材')) return;
        if (deleteMedia(m.name)) {
          S.sel = null;
          render();
          MW.toast(`已删除「${m.name}」`, 'ok', 1600);
        }
        break;
      }
      case 'dupMedia': {
        const m = S.sel;
        if (!m) return MW.toast('先选一个材料', 'warn');
        const nm = duplicateMedia(m.name);
        if (nm) {
          S.sel = S.media.find((x) => x.name === nm) || null;
          render();
          MW.toast(`已复制为「${nm}」`, 'ok', 1600);
        }
        break;
      }
      case 'newDiff': {
        if (!t || t.kind !== 'char') return;
        const sub = addDiff(t.name, '新建差分');
        if (sub) {
          S.selDiff = { name: t.name, diff: sub };
          S.sel = animMediaOf(t.name, sub);
          render();
          MW.toast(`已新增差分「${sub}」`, 'ok', 1600);
        }
        break;
      }
      case 'delDiff': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : 'default';
        if (d === 'default') return MW.toast('默认差分不能删除', 'warn');
        if (!await MW.native.confirm(`删除差分「${t.name}.${d}」？台词引用不会自动删除。`, '删除差分')) return;
        if (deleteCharOrDiff(t.name, d, false)) {
          S.selDiff = { name: t.name, diff: diffsOf(t.name)[0] || 'default' };
          S.sel = animMediaOf(t.name, S.selDiff.diff);
          render();
          MW.toast('差分已删除', 'ok', 1500);
        }
        break;
      }
      case 'delChar': {
        if (!t || t.kind !== 'char') return;
        if (!await MW.native.confirm(`删除整个角色「${t.name}」及其全部差分？台词引用不会自动删除。`, '删除角色')) return;
        if (deleteCharOrDiff(t.name, null, true)) {
          S.tabs = S.tabs.filter((x) => x.id !== 'char-' + t.name);
          S.active = S.tabs.length ? S.tabs[S.tabs.length - 1].id : '';
          S.sel = null; S.selDiff = null;
          render();
          MW.toast('角色已删除', 'ok', 1500);
        }
        break;
      }
      case 'sortByName': sortMedia('name'); break;
      case 'sortByType': sortMedia('type'); break;
      case 'sortByLabel': sortMedia('label'); break;
      case 'fitCanvas': await fitCanvasObject('contain'); break;
      case 'fitCover': await fitCanvasObject('cover'); break;
      case 'fitRestore': await restoreFitCanvas(); break;
      case 'fixPreview': fixPreview(S.sel && S.sel.name); break;
      case 'unfixPreview': unfixPreview(); break;
      case 'canvasFull': S.canvasFull = !S.canvasFull; render(); break;
      case 'moveUp': moveMedia(-1); break;
      case 'moveDown': moveMedia(1); break;
      case 'copyDiff': copyText(diffSyntax()); break;
      case 'undo': MW.undo && MW.undo(); break;
      case 'redo': MW.redo && MW.redo(); break;
      case 'find': { const el = root.querySelector('#enSearch'); if (el) el.focus(); break; }
      case 'insertSay': insertLine('[旁白]:新台词'); break;
      case 'insertBg': insertLine('<background>:' + firstOf('Background')); break;
      case 'insertSfx': insertLine('{' + firstOf('Audio') + '}'); break;
      case 'insertWait': insertLine('<set:speech_speed> 300'); break;
      case 'insertChapter': insertLine('#s 新章节'); break;
      case 'delLine': if (S.lineSel) MW.deleteLine(S.lineSel); break;
      case 'dupLine': if (S.lineSel) MW.duplicateLine(S.lineSel); break;
      case 'copyLine': copyText(MW.CommandZh.show(MW.getLine(S.lineSel || 1) || '')); break;
      case 'charPortrait': MW.setMode('pro'); MW.toast('差分立绘映射在专业模式的角色检查器里配置', 'ok', 1800); break;
      default: break;
    }
  }
  function firstOf(type) {
    const m = S.media.find((x) => x.type === type);
    return m ? m.name : (type === 'Audio' ? '音效' : '背景');
  }
  function insertLine(text) {
    if (!text) return;
    const at = S.lineSel || lineOrOne();
    MW.insertLine(at, text, '插入');
    MW.toast('已插入第 ' + ((MW.S.selection && MW.S.selection.line) || at + 1) + ' 行', 'ok', 1600);
    setTimeout(render, 150);
  }
  function pickNewTab() {
    const opened = S.tabs.filter((x) => x.kind === 'media').map((x) => x.type);
    const next = EDITORS.find((e) => opened.indexOf(e.key) < 0) || EDITORS[0];
    openTab({ id: 'media-' + next.key, kind: 'media', type: next.key });
  }

  function toggleSwap() {
    if (S.swapFrom) { S.swapFrom = null; MW.toast('已取消调换', 'ok', 1200); render(); return; }
    if (!S.sel) return MW.toast('先选第一个材料，再点调换', 'warn');
    S.swapFrom = S.sel;
    MW.toast('已选「' + S.sel.name + '」，再点另一个材料完成调换', 'ok', 2200);
    render();
  }
  function doSwap(a, b) {
    S.swapFrom = null;
    if (!a || !b || a.name === b.name) return;
    const pa = a.args.pos, pb = b.args.pos;
    const sa = a.args.scale, sb = b.args.scale;
    patchMedia(a.name, { pos: pb || [0, 0], scale: sb == null ? 1 : sb }, '调换');
    patchMedia(b.name, { pos: pa || [0, 0], scale: sa == null ? 1 : sa }, '调换');
    MW.toast('已调换「' + a.name + '」与「' + b.name + '」的位置', 'ok', 2000);
  }

  function switchVariant(type, label) {
    if (!type) return MW.toast(`「${label}」在当前内核里还没有对应类型`, 'warn', 2200);
    if (!S.sel) return MW.toast('先选一个材料', 'warn');
    const t = activeTab();
    const list = (VARIANTS[t && t.type]) || [];
    const sameType = list.length && list.every((v) => v.t === list[0].t);
    if (sameType) {
      patchMedia(S.sel.name, { anchor: label }, '切换' + label);
      MW.toast('已切换到「' + label + '」', 'ok', 1500);
      render();
      return;
    }
    if (S.sel.type === type) return MW.toast('已经是' + label, 'ok', 1200);
    const old = S.sel.type;
    const keepName = S.sel.name;
    patchMedia(keepName, { __type: type }, `改为${label}`);
    // 类型变了 → 切到目标页签，选中保持
    const ed = (TYPE_META[type] || {}).editor;
    if (ed) {
      const id = 'media-' + ed;
      if (!S.tabs.some((x) => x.id === id)) S.tabs.push({ id, kind: 'media', type: ed });
      S.active = id;
      S.sel = S.media.find((m) => m.name === keepName) || null;
    }
    MW.toast(`已从 ${old} 改为 ${type}`, 'ok', 1800);
    render();
  }

  function stepValue(key, delta) {
    const t = activeTab();
    if (t && t.kind === 'char' && ['SpeechRate', 'PitchRate'].includes(key)) {
      const d = S.selDiff ? S.selDiff.diff : 'default';
      const cur = Number(charField(t.name, d, key) || 0);
      const next = Math.max(-500, Math.min(500, Math.round(cur + delta)));
      setCharCell(t.name, d, key, String(next));
      render();
      return;
    }
    const m = S.sel;
    if (!m) return;
    const def = key === 'interactive_scale' ? 1 : 0;
    const cur = Number(m.args[key] == null ? def : m.args[key]);
    let next = Math.round((cur + delta) * 1000) / 1000;
    if (key === 'interactive_scale') next = Math.max(0.02, next);
    patchMedia(m.name, { [key]: next }, '调整' + key);
    render();
  }




  async function editAction(a) {
    const m = S.sel;
    const t = activeTab();
    if (a.indexOf('help:') === 0) {
      const ty = a.slice(5);
      return MW.toast(`类型 ${ty}：${typeHelp(ty)}`, 'ok', 3600);
    }
    if (a.indexOf('editList:') === 0) {
      if (!m) return;
      const key = a.slice(9);
      const cur = m.args[key];
      const v = await MW.native.prompt(`编辑「${key}」列表（JSON 数组，例如 [\"left\"] 或 [[100,100]]）`, JSON.stringify(cur == null ? [] : cur));
      if (v == null) return;
      try {
        const parsed = JSON.parse(v);
        if (!Array.isArray(parsed)) throw new Error('not array');
        patchMedia(m.name, { [key]: parsed }, '设置' + key);
        render();
      } catch (e) { MW.toast('JSON 格式不对，需要数组', 'warn'); }
      return;
    }
    if (a.indexOf('pickFile:') === 0) {
      if (!m) return;
      void pickPathFor(a.slice(9));
      return;
    }
    if (a.indexOf('pickRGBA:') === 0) {
      if (!m) return;
      const key = a.slice(9);
      const cur = Array.isArray(m.args[key]) ? m.args[key] : [0, 0, 0, 255];
      const inp = document.createElement('input'); inp.type = 'color';
      inp.value = '#' + cur.slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('');
      inp.style.cssText = 'position:fixed;left:-100px;top:0';
      document.body.appendChild(inp);
      inp.addEventListener('input', async () => {
        const hex = inp.value.replace('#', '');
        const rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        const al = await MW.native.prompt('透明度 0-255', String(cur[3] == null ? 255 : cur[3]));
        if (al == null) { inp.remove(); return; }
        patchMedia(m.name, { [key]: rgb.concat([Math.max(0, Math.min(255, Number(al) || 0))]) }, '设置颜色');
        inp.remove();
      });
      inp.click();
      setTimeout(() => inp.remove(), 20000);
      return;
    }
    if (a.indexOf('num:') === 0) {
      const key = a.slice(4);
      const tc = activeTab();
      if (tc && tc.kind === 'char' && ['SpeechRate', 'PitchRate'].includes(key)) {
        const d = S.selDiff ? S.selDiff.diff : 'default';
        const v0 = await MW.native.prompt('输入 ' + key + ' 的数值（-500 ~ 500）', charField(tc.name, d, key) || '0');
        if (v0 == null) return;
        const n0 = Math.max(-500, Math.min(500, Number(v0)));
        if (isNaN(n0)) return MW.toast('请输入数字', 'warn');
        setCharCell(tc.name, d, key, String(n0));
        return render();
      }
      const v = await MW.native.prompt('输入 ' + key + ' 的数值', m && m.args[key] != null ? m.args[key] : '');
      if (v == null) return;
      const n = Number(v);
      if (isNaN(n)) return MW.toast('请输入数字', 'warn');
      return patchMedia(m.name, { [key]: n }, '设置' + key);
    }
    if (a.indexOf('charcol:') === 0) {
      const tc = activeTab();
      if (!tc || tc.kind !== 'char') return;
      const key = a.slice(8);
      const d = S.selDiff ? S.selDiff.diff : 'default';
      const v = await MW.native.prompt('自定义列「' + key + '」的值', charField(tc.name, d, key) || '');
      if (v == null) return;
      setCharCell(tc.name, d, key, v);
      return render();
    }
    if (a.indexOf('pickIconFiles:') === 0) {
      if (!m) return;
      const key = a.slice(13);
      const spec = { title: '选择图标文件（可多选）', filter: '图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp|所有文件 (*.*)|*.*' };
      let picked = [];
      try {
        picked = await MW.native.pickFiles('image', true, { title: spec.title, filter: spec.filter });
      } catch (e) { return MW.toast('未能打开文件选择框：' + (e && e.message ? e.message : e), 'warn'); }
      if (!picked.length) return;
      const vals = picked.map((p) => normalizePropertyPath(p)).filter(Boolean);
      if (!vals.length) return;
      patchMedia(m.name, { [key]: vals }, '设置' + key);
      render();
      return;
    }
    if (a === 'voice') {
      const tc = activeTab();
      if (!tc || tc.kind !== 'char') return;
      return openVoiceChooser(tc.name, S.selDiff ? S.selDiff.diff : 'default');
    }
    if (a === 'addCharCol') {
      const tc = activeTab();
      if (!tc || tc.kind !== 'char') return;
      const v = await MW.native.prompt('请输入自定义列名', '', '新建自定义列');
      if (v == null) return;
      const r = addCustomColumn(v);
      if (!r.ok) return MW.toast(r.error, 'warn');
      render();
      MW.toast(`已添加自定义列「${r.column}」`, 'ok', 1600);
      return;
    }
    if (a === 'delCharCol') {
      const tc = activeTab();
      if (!tc || tc.kind !== 'char') return;
      const std = ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'];
      const custom = charTableHead().filter((h) => !std.includes(h));
      if (!custom.length) return MW.toast('没有自定义列可删除', 'warn');
      const v = await MW.native.prompt('要删除的自定义列：\n' + custom.join('\n'), custom[0], '删除自定义列');
      if (v == null) return;
      const key = String(v).trim();
      if (!custom.includes(key)) return MW.toast('没有这个自定义列', 'warn');
      if (!await MW.native.confirm(`删除自定义列「${key}」？\n所有角色这一列的数据都会移除。`, '删除自定义列')) return;
      const r = deleteCustomColumn(key);
      if (!r.ok) return MW.toast(r.error, 'warn');
      render();
      MW.toast(`已删除自定义列「${key}」`, 'ok', 1600);
      return;
    }
    switch (a) {
      case 'edit:marker': {
        if (!m) return;
        const v = await MW.native.prompt('标记格式（A/B 会被替换为当前/最大值）', m.args.marker || 'A/B');
        if (v != null && v !== '') patchMedia(m.name, { marker: v }, '设置标记格式');
        break;
      }
      case 'rename': {
        if (!m && !(t && t.kind === 'char')) return;
        const old = m ? m.name : '';
        const v = await MW.native.prompt('新的媒体名（会同步更新剧本与角色表引用）', old);
        if (v && v !== old) void renameMedia(old, v);
        break;
      }
      case 'pickLabelColor': {
        if (!m) return;
        const hint = MW.EchoLabels?.LIST ? MW.EchoLabels.LIST.map((x) => `${x.zh}`).join(' / ') : 'Lavender / Violet / Forest';
        const curLbl = MW.EchoLabels?.resolve ? MW.EchoLabels.resolve(m.args.label_color) : null;
        const v = await MW.native.prompt(`输入标色名（可选：${hint}）`, curLbl ? curLbl.zh : (m.args.label_color || '薰衣草粉'));
        if (v) {
          const hit = MW.EchoLabels?.resolve ? MW.EchoLabels.resolve(v) : null;
          patchMedia(m.name, { label_color: hit ? hit.key : v }, '设置标色');
        }
        break;
      }
      case 'browsePath': case 'browseFont': {
        if (!m) return;
        const key = a === 'browseFont' ? 'fontfile' : 'filepath';
        await pickPathFor(key);
        break;
      }
      case 'pickPos': case 'pickTextPos': {
        // 支持 pickPos:mt_pos 形式，把坐标写到指定字段（气球/动态气泡/聊天窗等）
        const key = a.indexOf(':') > 0 ? a.slice(a.indexOf(':') + 1) : (a === 'pickTextPos' ? 'mt_pos' : 'pos');
        S.pickPos = true; S.pickKey = key; render();
        MW.toast(`在画布上点一下设置${key}（Esc 取消）`, 'ok', 1800); break;
      }
      case 'pickColor': {
        if (!m) return;
        const v = await MW.native.prompt('颜色，格式 r,g,b,a', Array.isArray(m.args.color) ? m.args.color.join(',') : '255,255,255,255');
        if (!v) return;
        const arr = v.split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n));
        if (arr.length) patchMedia(m.name, { color: arr }, '设置颜色');
        break;
      }
      case 'pickFont': {
        if (!m) return;
        const fonts = S.media.filter((x) => ['Text', 'RichText', 'StrokeText'].indexOf(x.type) >= 0).map((x) => x.name);
        if (!fonts.length) return MW.toast('工程里还没有字体材料', 'warn');
        const v = await MW.native.prompt('绑定字体材料：\n' + fonts.slice(0, 20).join('\n'), m.args.font || fonts[0]);
        if (v) patchMedia(m.name, { font: v }, '绑定字体');
        break;
      }
      case 'pickTextPos': {
        const v = await MW.native.prompt('文本位置，格式 x,y', Array.isArray(m.args.textpos) ? m.args.textpos.join(',') : '0,0');
        if (!v) return;
        const arr = v.split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n));
        if (arr.length === 2) patchMedia(m.name, { textpos: arr }, '设置文本位置');
        break;
      }
      case 'pickAlign': {
        const v = await MW.native.prompt('水平对齐：居中对齐 / 左对齐 / 右对齐', m.args.align || '居中对齐');
        if (v) patchMedia(m.name, { align: v }, '设置对齐');
        break;
      }
      case 'toggleLoop': {
        if (!m) return;
        patchMedia(m.name, { loop: !(m.args.loop === false) }, '切换循环');
        break;
      }
      case 'renameChar': {
        if (!t || t.kind !== 'char') return;
        void renameChar(t.name);
        break;
      }
      case 'renameDiff': {
        if (!t || t.kind !== 'char') return;
        const diff = S.selDiff ? S.selDiff.diff : 'default';
        if (diff === 'default') return MW.toast('default 是初始立绘，不能重命名', 'warn');
        void renameDiff(t.name, diff);
        break;
      }
      case 'newDiff': {
        if (!t || t.kind !== 'char') return;
        const sub = addDiff(t.name, '新建差分');
        if (sub) {
          const id = 'char-' + t.name;
          S.active = S.tabs.some((x) => x.id === id) ? id : S.active;
          S.selDiff = { name: t.name, diff: sub };
          S.sel = animMediaOf(t.name, sub);
          render();
          MW.toast(`已新增差分「${sub}」`, 'ok', 1600);
        }
        break;
      }
      case 'delDiff': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : 'default';
        if (d === 'default') return MW.toast('默认差分不能删除', 'warn');
        if (!await MW.native.confirm(`删除差分「${t.name}.${d}」？台词引用不会自动删除。`, '删除差分')) return;
        if (deleteCharOrDiff(t.name, d, false)) {
          S.selDiff = { name: t.name, diff: diffsOf(t.name)[0] || 'default' };
          S.sel = animMediaOf(t.name, S.selDiff.diff);
          render();
          MW.toast('差分已删除', 'ok', 1500);
        }
        break;
      }
      case 'delChar': {
        if (!t || t.kind !== 'char') return;
        if (!await MW.native.confirm(`删除整个角色「${t.name}」及其全部差分？台词引用不会自动删除。`, '删除角色')) return;
        if (deleteCharOrDiff(t.name, null, true)) {
          S.tabs = S.tabs.filter((x) => x.id !== 'char-' + t.name);
          S.active = S.tabs.length ? S.tabs[S.tabs.length - 1].id : '';
          S.sel = null; S.selDiff = null;
          render();
          MW.toast('角色已删除', 'ok', 1500);
        }
        break;
      }
      case 'pickDiff': {
        if (!t || t.kind !== 'char') return;
        const ds = diffsOf(t.name);
        const v = await MW.native.prompt('选择差分：\n' + ds.join('\n'), S.selDiff ? S.selDiff.diff : ds[0]);
        if (v && ds.indexOf(v) >= 0) { S.selDiff = { name: t.name, diff: v }; S.sel = animMediaOf(t.name, v); render(); }
        break;
      }
      case 'browseDiff': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : (diffsOf(t.name)[0] || 'default');
        let picked;
        try { picked = await pickNativePath(filePickerSpec('Animation', 'filepath'), portraitOf(t.name, d) || ''); }
        catch (e) { return MW.toast('未能打开文件选择框：' + e.message, 'warn'); }
        if (!picked) return;
        const v = normalizePropertyPath(picked);
        if (v) { MW.setPortrait && MW.setPortrait(t.name, d, v); render(); }
        break;
      }
      case 'pickDiffMedia': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : (diffsOf(t.name)[0] || 'default');
        const v = await MW.native.prompt('这个差分对应哪个立绘材料名？', (animMediaOf(t.name, d) || {}).name || '');
        if (!v) return;
        MW.setPortrait && MW.setPortrait(t.name, d, v);
        render();
        break;
      }
      default: break;
    }
  }
  function typeHelp(ty) {
    const H = {
      Background: '整屏背景图，pos 为左上角坐标，scale 缩放；剧本里用 <background>:名字。',
      Animation: '立绘，按 tick 拍率播放；剧本里用 <animation>:名字，位置决定站在哪。',
      Bubble: '对话框素材，绑定字体与文本位置，剧本里用 <bubble>:名字。',
      Text: '纯字体材料，用于主文本，字号与单行字数在样式里调。',
      RichText: '富文本材料，支持行内标记与图标化关键字。',
      StrokeText: '描边字体材料，适合做标题。',
      Audio: '音效，剧本里用 {名字} 播放，音量按 0–100。',
      BGM: '背景音乐，剧本里用 <BGM>:名字 切换。',
      FreePos: '位置定义，可被 <set:...> 或脚本引用，用来复用一个坐标。',
    };
    return H[ty] || '该类型暂未登记说明。';
  }

  function doApply() {
    const m = S.sel;
    if (!m) return;
    const cmd = syntaxFor(m);
    if (!cmd) {
      if (m.type === 'FreePos') return MW.toast('位置材料可在专业模式绑定给角色', 'ok', 1800);
      if (TYPE_META[m.type] && TYPE_META[m.type].label === '字体') {
        return MW.toast('字体材料在专业模式的检查器里设为主文本', 'ok', 2000);
      }
      return MW.toast('这个类型不支持一键插入', 'warn');
    }
    if (m.type === 'Audio') previewSound();
    const at = S.lineSel || lineOrOne();
    MW.insertLine(at, cmd, '插入' + (TYPE_META[m.type] || {}).label);
    S.lineSel = (MW.S.selection && MW.S.selection.line) || at + 1;
    MW.toast(`已插入第 ${S.lineSel} 行：${cmd}`, 'ok', 2200);
    setTimeout(render, 150);
  }
  function doApplyDiff() {
    if (!S.selDiff) return;
    const cmd = diffSyntax();
    const at = S.lineSel || lineOrOne();
    MW.insertLine(at, cmd, '插入立绘差分');
    S.lineSel = (MW.S.selection && MW.S.selection.line) || at + 1;
    MW.toast(`已插入第 ${S.lineSel} 行：${cmd}`, 'ok', 2200);
    setTimeout(render, 150);
  }
  function syntaxFor(m) {
    if (!m) return '';
    if (m.type === 'Background') return `<background>:${m.name}`;
    if (m.type === 'Animation') return `<animation>:${m.name}`;
    if (m.type === 'Bubble') return `<bubble>:${m.name}`;
    if (m.type === 'BGM') return `<BGM>:${m.name}`;
    if (m.type === 'Audio') return `{${m.name}}`;
    return '';
  }
  function diffSyntax() {
    if (!S.selDiff) return '';
    const m = animMediaOf(S.selDiff.name, S.selDiff.diff);
    return `<animation>:${m ? m.name : S.selDiff.name + '_' + S.selDiff.diff}`;
  }

  function mediaPreviewActive() {
    if (previewAudio && !previewAudio.paused && !previewAudio.ended) return true;
    if (root && [...root.querySelectorAll('video')].some((v) => !v.paused && !v.ended)) return true;
    return !!(MW.S && MW.S.playing);
  }
  function stopAllPlayback() {
    if (previewAudio) {
      try { previewAudio.pause(); previewAudio.currentTime = 0; } catch (e) {}
      previewAudio = null;
    }
    if (root) root.querySelectorAll('video').forEach((v) => {
      if (!v.paused) { try { v.pause(); v.currentTime = 0; } catch (e) {} }
    });
    if (MW.S && MW.S.playing) { try { MW.pause?.(); } catch (e) {} }
    try { MW.Sound?.stopAudition?.(); } catch (e) {}
    try { MW.Sound?.cancelSpeak?.(); } catch (e) {}
    try { MW.Sound?.setPlaying?.(false); } catch (e) {}
  }
  function previewSound() {
    const p = S.sel && (S.sel.args.filepath || S.sel.args.audio);
    if (!p) return MW.toast('这个材料没有音频文件', 'warn');
    const url = MW.assetURL(p) || MW.assetURL(S.sel.name);
    const playable = /^(?:blob:|https?:|data:|\/api\/asset)/i.test(url) || /\.(wav|mp3|ogg|opus|flac|aac|m4a|wma|aiff|aif|m4b)$/i.test(p) || MW.isFilePath(p);
    if (!url || !playable) return MW.toast('这个素材没有可播放文件', 'warn');
    if (previewAudio) { try { previewAudio.pause(); } catch (e) {} previewAudio = null; }
    const a = new Audio(url);
    previewAudio = a;
    a.addEventListener('ended', () => { if (previewAudio === a) previewAudio = null; }, { once: true });
    const mediaGain = MW.mediaVolumeGain ? MW.mediaVolumeGain(S.sel.name) : 1;
    a.volume = Math.max(0, Math.min(1, (MW.S.volume != null ? MW.S.volume : 0.7) * mediaGain));
    a.play().catch(() => {
      if (previewAudio === a) previewAudio = null;
      MW.toast('浏览器拦截了播放，先点一下页面再试', 'warn');
    });
    MW.toast('正在试听：' + S.sel.name, 'ok', 1400);
  }

  function copyText(text) {
    if (!text) return MW.toast('没有可复制的内容', 'warn');
    const done = () => MW.toast('已复制：' + (text.length > 28 ? text.slice(0, 28) + '…' : text), 'ok', 1400);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { MW.toast('复制失败', 'err'); }
    ta.remove();
  }


  /* ---------------- 键盘 ---------------- */
  async function onKey(e) {
    if (e.defaultPrevented || e.isComposing || e.keyCode===229 || e.target.closest?.('.rgl-rail,.rgl-popup,.rgl-findbar')) return;
    if (!root || MW.Home.active || MW.S.mode !== 'normal') return;
    if(document.querySelector('#modalRoot.open, #nativeDialogRoot .native-dialog, #attrDlgHost:not([hidden]):not(:empty), #mwRelink[open], [data-modal-overlay]'))return;
    const t0 = activeTab();
    const tag = (e.target && e.target.tagName) || '';
    if (e.key === 'Escape' && drag) {
      e.preventDefault(); e.stopPropagation();
      if (drag.el) drag.el.classList.remove('dragging');
      drag = null; refreshCanvasOnly(); return;
    }
    if (handleVideoKey(e, t0)) return;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (t0?.kind === 'media' && S.sel) { e.preventDefault(); void act('rename'); return; }
      if (t0?.kind === 'char' && S.selDiff) { e.preventDefault(); void act('renameDiff'); return; }
    }
    if (e.key === 'Escape') {
      if(t0?.kind==='char' && pickedDiffs.size){clearDiffPicks();render();return;}
      if(t0?.kind==='media' && Array.isArray(S.multi) && S.multi.length > 1){S.multi=S.sel?[S.sel.name]:[];render();return;}
      if (S.canvasFull) { S.canvasFull = false; render(); return; }
      if (S.pickPos) { S.pickPos = false; render(); }
      if (S.swapFrom) { S.swapFrom = null; render(); }
      return;
    }
    // 官方 IPW：方向键微调选中交互点（Shift=100 / Ctrl=10 / 默认=1）
    if(t0?.kind==='char'&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){
      e.preventDefault();syncDiffSelection();
      for(const d of diffsOf(t0.name))pickedDiffs.add(diffId(t0.name,d));
      render();return;
    }
    if (S.ipwSel && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const multi = e.shiftKey ? 100 : (e.ctrlKey || e.metaKey ? 10 : 1);
      const dv = { ArrowUp: [0, -multi], ArrowDown: [0, multi], ArrowLeft: [-multi, 0], ArrowRight: [multi, 0] }[e.key];
      if (ipwRefine(dv)) { e.preventDefault(); return; }
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if (e.ctrlKey && e.key === 's') { e.preventDefault(); MW.saveProject(); }
      if (e.ctrlKey && e.key === 'z') { e.preventDefault(); MW.undo && MW.undo(); }
      if (e.ctrlKey && e.key === 'y') { e.preventDefault(); MW.redo && MW.redo(); }
      const mediaTab = t0 && t0.kind === 'media';
      if (mediaTab && e.ctrlKey && String(e.key).toLowerCase() === 'e') {
        e.preventDefault();
        fixPreview(S.sel && S.sel.name);
        return;
      }
      if (mediaTab && e.ctrlKey && String(e.key).toLowerCase() === 'q') {
        e.preventDefault();
        unfixPreview();
        return;
      }
      if (e.altKey && !e.ctrlKey && String(e.key).toLowerCase() === 'v') {
        e.preventDefault();
        if (t0?.kind === 'char') pasteDiffAttrs(t0.name, selectedDiffList(t0.name));
        else pasteAttributes();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'c' && t0?.kind === 'char') { e.preventDefault(); copyDiffRows(t0.name); return; }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'v' && t0?.kind === 'char') {
        e.preventDefault();
        const cur = S.selDiff && S.selDiff.name === t0.name ? S.selDiff.diff : (diffsOf(t0.name)[0] || 'default');
        pasteDiffRows(t0.name, cur, false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'c' && mediaTab) { e.preventDefault(); copyElements(); return; }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'v' && mediaTab) { e.preventDefault(); pasteElements(); return; }
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'a' && mediaTab) {
        e.preventDefault(); S.multi = mediaOf(t0).map((m) => m.name); render(); return;
      }
      if (e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && mediaTab) {
        e.preventDefault(); moveMedia(e.key === 'ArrowUp' ? -1 : 1); return;
      }
      return;
    }
    const t = activeTab();
    if (e.key === 'Delete' && t && t.kind === 'char') {
      e.preventDefault();
      void deleteDiffs(t.name, selectedDiffList(t.name));
      return;
    }
    if (e.key === 'Delete' && t && t.kind === 'media' && (S.sel || (S.multi && S.multi.length))) {
      e.preventDefault();
      const targets = (Array.isArray(S.multi) && S.multi.length > 1) ? [...new Set(S.multi)] : (S.sel ? [S.sel.name] : []);
      if (!targets.length) return;
      const msg = targets.length > 1 ? `删除选中的 ${targets.length} 个素材？` : `删除素材「${targets[0]}」？`;
      if (await MW.native.confirm(msg, '删除素材')) {
        let removed = 0;
        for (const nm of targets) if (deleteMedia(nm)) removed++;
        S.sel = null; S.multi = [];
        render();
        if (removed) MW.toast(`已删除 ${removed} 个素材`, 'ok', 1600);
      }
      return;
    }
    if (e.key === 'Tab' && t && t.kind === 'media') {
      e.preventDefault(); S.canvasFull = !S.canvasFull;
      render();
      return;
    }
    if (e.key === '/') { e.preventDefault(); const s = root.querySelector('#enSearch'); if (s) s.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (t && t.kind === 'script') {
        const ed=MW._normEditor;
        if (!ed || e.target.closest?.('button,select,[role=tab]')) return;
        ed.selectLine((ed.getLine()||1)+(e.key==='ArrowDown'?1:-1));
        e.preventDefault(); return;
      }
      const list = t && t.kind === 'char' ? diffsOf(t.name) : mediaOf(t);
      if (!list || !list.length) return;
      const curName = S.sel ? S.sel.name : '';
      let idx = 0;
      if (t.kind === 'char') idx = Math.max(0, diffsOf(t.name).indexOf(S.selDiff ? S.selDiff.diff : ''));
      else idx = Math.max(0, list.findIndex((m) => m.name === curName));
      const nx = Math.max(0, Math.min(list.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)));
      if (t.kind === 'char') {
        pickDiff(t.name,nx,e);e.preventDefault();return;
      } else {
        S.sel = list[nx];
        S.multi = S.sel ? [S.sel.name] : [];
      }
      render();
      root.querySelector(`[data-card="${nx}"]`)?.scrollIntoView({ block: 'nearest' });
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter') { if (t && t.kind === 'char') doApplyDiff(); else doApply(); e.preventDefault(); }
  }

  /* ---------------- 无头测试入口 ---------------- */
  function applyDebug() {
    let q;
    try { q = new URLSearchParams(location.search); } catch (_) { return false; }
    const tab = q.get('tab');
    if (tab === 'script') {
      const ep = q.get('ep') || (MW.S.source && MW.S.source.episode) || '';
      if (ep) {
        if (!S.tabs.some((x) => x.id === 'script-' + ep)) S.tabs.push({ id: 'script-' + ep, kind: 'script', ep });
        S.active = 'script-' + ep;
      }
    }
    const ln = parseInt(q.get('line'), 10);
    if (ln > 0) { S.lineSel = ln; if (MW.S.selection) MW.S.selection.line = ln; }
    const mt = q.get('media');
    if (mt && EDITORS.some((e) => e.key === mt)) {
      const id = 'media-' + mt;
      if (!S.tabs.some((x) => x.id === id)) S.tabs.push({ id, kind: 'media', type: mt });
      S.active = id;
      if (!q.get('sel')) {
        const first = mediaOf({ kind: 'media', type: mt })[0];
        S.sel = first || null;
        S.multi = first ? [first.name] : [];
      }
    }
    const ch = q.get('char');
    if (ch) {
      const id = 'char-' + ch;
      if (!S.tabs.some((x) => x.id === id)) S.tabs.push({ id, kind: 'char', name: ch });
      S.active = id;
      const d = q.get('diff') || diffsOf(ch)[0] || 'default';
      S.selDiff = { name: ch, diff: d };
      S.sel = animMediaOf(ch, d);
    }
    if (q.get('sel')) {
      const m = S.media.find((x) => x.name === q.get('sel'));
      if (m) S.sel = m;
    }
    const rglmenu = q.get('rglmenu');
    if (rglmenu) {
      setTimeout(() => { const ed = MW.RGLEditor && MW.RGLEditor.getInstance && MW.RGLEditor.getInstance(); if (ed) MW.RGLEditor.debugMenu(rglmenu); }, 500);
    }
    const seq = q.get('epseq');
    if (seq) {
      const list = seq.split(',').map((s) => s.trim()).filter(Boolean);
      setTimeout(async () => { for (const e2 of list) await openEpisode(e2); render(); }, 0);
      return true;
    }
    return false;
  }

  /* ---------------- 挂载 ---------------- */
  function mount() {
    root = document.getElementById('echoNormal');
    if (!root) return;
    bindFitUndoGuard();
    const tryLoad = () => {
      if (MW.S && MW.S.doc) load();
      else if(!MW.S.ready)setTimeout(tryLoad, 300);
    };
    tryLoad();
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onDocClick);
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    document.addEventListener('pointercancel', () => {
      if (!drag) return;
      if (drag.el) drag.el.classList.remove('dragging');
      drag = null; refreshCanvasOnly();
    });
    window.addEventListener('blur', () => {
      if (!drag) return;
      if (drag.el) drag.el.classList.remove('dragging');
      drag = null; refreshCanvasOnly();
    });
    document.addEventListener('dragover', onFileDragOver);
    document.addEventListener('drop', onFileDrop);
    document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) hideFileDropHint(); });
    window.addEventListener('blur', hideFileDropHint);
    if (MW.on) {
      MW.on('project',({keepTabs}={})=>{
        stopAllPlayback();
        if(!S.ready)S.ready=true;
        if(!keepTabs){S.tabs=[];S.active='';}
        S.lineSel=0;S.sel=S.selDiff=null;S.menu=null;S.audioMagic={};
        S.fitRestore={};S.videos=[];S.videoSel='';S.videoDoc=null;S.videoPending=null;
        if(currentEp())activateScript(currentEp());
        syncMedia();ensureTab();
        // 首次打开工程：立即用新 doc 重绘左树/卡片/角色，不等后续 compiled/doc 的延迟刷新
        if (MW.S.mode === 'normal' && S.ready) requestAnimationFrame(() => { try { syncMedia(); render(); } catch (e) { console.error(e); } });
      });
      MW.on('mode', () => {
        clearTimeout(MW._normRenderTimer);
        if (MW.S.mode!=='normal' || !S.ready) return;
        syncMedia(); S.lineSel=MW.S.selection.line; render();
      });
      MW.on('doc', () => {
        if (MW.S.mode !== 'normal' || !S.ready) return;
        syncMedia();
        // 打开另一个真实工程后重新检测脱机素材（同一工程只弹一次）
        setTimeout(maybeRelocate, 500);
        // 普通模式左树/页签/属性必须跟随 doc 更新（导入、改名、切集后不再停在旧数据）；
        // 若用户正在内联输入数值/名称（.val-inline-input），先延后重绘以免打断输入。
        const deferDocRender = () => {
          clearTimeout(MW._normRenderTimer);
          MW._normRenderTimer = setTimeout(() => {
            if (root && root.querySelector('.val-inline-input')) { deferDocRender(); return; }
            try { render(); } catch (e) { console.error(e); }
          }, 120);
        };
        deferDocRender();
      });
      MW.on('asset-loaded', MW.debounce(() => {
        if (MW.S.mode !== 'normal' || !S.ready) return;
        const tab = activeTab();
        // 只局部刷新当前预览画布（IPW 绿点按原图尺寸重算），不重建卡片与剧本编辑器 DOM。
        if (!tab || (tab.kind !== 'media' && tab.kind !== 'char')) return;
        for(const img of document.querySelectorAll('#echoNormal [data-font-card]')){
          const media=S.media.find(m=>m.name===img.dataset.fontCard);if(!media)continue;
          const sample=MW.Stage.textSample(media,'测试文本 Aa 123');
          img.src=sample.url;img.width=sample.width;img.height=sample.height;
        }
        const obj = canvasTarget();
        if (!obj) return;
        if (['Animation', 'Sprite', 'Background', 'Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow', 'GroupedAnimation',
             'Text', 'RichText', 'StrokeText', 'HPLabel'].includes(obj.type)) {
          try { refreshCanvasOnly(); } catch (e) { /* 忽略单次重绘异常 */ }
        }
      }, 120));
      MW.on('compiled', (change) => {
        if (MW.S.mode !== 'normal'||change?.kind==='text'||change?.kind==='appearance'||change?.kind==='same') return;
        syncMedia();
        const t = activeTab();
        if (t && t.kind === 'script' && MW._normEditor && MW._normEditor.setDiagnostics) {
          MW._normEditor.setDiagnostics((MW.S.diags && MW.S.diags.errors) || []);
        }
      });
    }
  }
  function onDocClick(e) {
    if (!S.menu) return;
    if (e.target && e.target.closest && e.target.closest('.en-menu')) return;
    S.menu = null;
    const m = root && root.querySelector('.en-menu');
    if (m) m.remove();
  }

  window.MWEcho = {
    reload: () => load(),
    locateMedia: () => openRelocateDialog(),
    state: S,
    open: (t) => openTab(t),
    openScript: (ep) => openEpisode(ep || currentEp() || '当前剧本'),
    openEpisode: (ep) => openEpisode(ep),
    // 官方交互复刻调试接口（供无头验收使用）
    debug: {
      ipwDots: () => ipwDots(canvasTarget()),
      copyAttrs: copyAttributes,
      pasteAttrs: pasteAttributes,
      sortByName: () => sortMedia('name'),
      moveMedia: moveMedia,
      rename: renameMedia,
      attrDlg: () => S.attrDlg,
      multi: () => S.multi.slice(),
      addMedia: (type, path, name) => addMedia(type, path, name),
      deleteMedia: (name) => deleteMedia(name),
      duplicateMedia: (name) => duplicateMedia(name),
      makeMediaLine: (type, name, path) => makeMediaLine(type, name, path),
      patchMedia: (name, patch, label) => patchMedia(name, patch, label),
      sync: () => syncMedia(),
      parseMediaText: (text) => parseMediaText(text),
      ser: ser,
      batchAdd: batchAdd,
      checkMedia: () => checkMediaMissing(),
      relocate: (preset) => openRelocateDialog(preset),
      openTab: (t) => openTab(t),
      openVoice: (name, subtype) => openVoiceChooser(name, subtype),
    },
  };

  // 先挂载公开调试接口，再启动界面挂载；即使首屏挂载出现异常也不会丢掉 MWEcho。
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
