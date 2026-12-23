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
    Animation: [{ t: 'Animation', n: '立绘' }, { t: 'Sprite', n: '简易精灵立绘' }, { t: 'Spine', n: 'spine立绘' }],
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
    return {...obj,args:{...obj.args,pos:[g.x,g.y],mt_pos:[g.textX,g.textY],scale:g.imageScale,
      ht_pos:obj.type==='Balloon'?g.headers.map(h=>[h.x,h.y]):[g.headerX,g.headerY]}};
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

  /** 每个音频素材各自的“音效魔术师用途”草稿；默认不定义，由玩家按需选择。 */
  function audioMagicFor(name) {
    const map = S.audioMagic && !('mode' in S.audioMagic) ? S.audioMagic : (S.audioMagic = {});
    if (!name) return { mode: 'none', fx: '机器人' };
    if (!map[name] || typeof map[name] !== 'object') map[name] = { mode: 'none', fx: '机器人' };
    return map[name];
  }

  /** 官方 NewElementCommand 右键：从文件批量新增 */
  function batchAdd(type) {
    const label = (TYPE_META[type] || {}).label || type;
    if (['Pos', 'FreePos', 'PosGrid', 'BezierCurve'].indexOf(type) >= 0) {
      return MW.toast('位置类材料没有文件，不能批量新增', 'warn');
    }
    if (!MEDIA_DEFAULTS[type]?.some(([k])=>['filepath','fontfile'].includes(k))) return MW.toast('请选用带文件的素材类型','warn');
    const doc=MW.S.doc, before=doc.media, accept=TYPE_META[type].editor==='Text'?'.ttf,.otf':
      TYPE_META[type].editor==='Audio'?'.wav,.ogg,.mp3,.m4a,.flac,.aac,.opus,.wma,.aiff,.aif,.m4b':'.jpg,.jpeg,.webp,.png,.gif';
    let closed=false;
    const stale=()=>closed||doc!==MW.S.doc||doc.media!==before||MW.S.ui.previewDoc||MW.Atelier?.practicing;
    MW.Dialogs.open({title:'批量新增 · '+label,sub:'多选文件会复制到本机素材库，单个不超过 256 MB。引用已有工程文件，可直接粘贴路径。',
      body:`<div class="batch-media"><label>选择文件 · ${esc(accept)}<input id="batchFiles" type="file" multiple accept="${accept}"></label>
        <label>或粘贴路径，每行一个<textarea id="batchPaths" class="input" rows="4" placeholder="可直接粘贴资源管理器复制的路径"></textarea></label>
        <div id="batchStatus" role="status">确认后一次新增，重名自动区分。撤销不会删除素材库文件。</div></div>`,
      footer:'<button class="btn" data-close="1">取消</button><button class="btn primary" id="batchOk" disabled>新增</button>',
      onClose(){closed=true;},mount(box){
        const files=box.querySelector('#batchFiles'),paths=box.querySelector('#batchPaths'),status=box.querySelector('#batchStatus'),ok=box.querySelector('#batchOk');
        const pasted=()=>[...new Set(paths.value.split(/\r?\n/).map(x=>x.trim().replace(/^"(.*)"$/,'$1').replace(/\\/g,'/')).filter(Boolean))];
        const uploaded=new Map();
        function count(){const n=files.files.length+pasted().length;ok.textContent=`新增 ${n} 项`;ok.disabled=!n;}
        files.onchange=count;paths.oninput=count;
        ok.onclick=async()=>{
          const sources=pasted().map(path=>({path,name:fileStem(path)}));
          files.disabled=paths.disabled=ok.disabled=true;
          try {
            if(stale())throw Error('请切回自己的工程并重新打开批量新增。');
            for(const file of files.files){
              if(stale())throw Error('工程已变化，没有修改素材表。');
              if(!accept.split(',').some(ext=>file.name.toLowerCase().endsWith(ext)))throw Error('文件类型不匹配：'+file.name);
              if(file.size>256*1024*1024)throw Error('单个文件不能超过 256 MB：'+file.name);
              status.textContent='正在复制 · '+file.name;
              if(!uploaded.has(file)){
                // 先在本地解码，损坏的图片不入库。仅校验文件头无法发现截断图片。
                if(accept.includes('.png')){
                  try {const bitmap=await createImageBitmap(file);bitmap.close();}
                  catch {throw Error('图片文件头或内容无效：'+file.name);}
                  if(stale())throw Error('工程已变化，没有修改素材表。');
                }
                const res=await fetch('/api/media/upload?name='+encodeURIComponent(file.name),{method:'POST',headers:{'X-MW-Video':'1'},body:file});
                const r=await res.json();if(!res.ok||!r.ok)throw Error(r.error?.message||'复制失败：'+file.name);
                uploaded.set(file,r.path);
              }
              sources.push({path:uploaded.get(file),name:fileStem(file.name)});
            }
            if(stale())throw Error('工程已变化，没有修改素材表。');
            const names=new Set(S.media.map(m=>m.name));
            const made=sources.map(({path,name})=>{
              const base=name;for(let i=2;names.has(name);i++)name=base+'_'+i;
              names.add(name);return makeMediaLine(type,name,path);
            });
            if(!made.length)return;
            MW.mark('批量新增'+label);doc.media=[String(before||'').trimEnd(),...made.map(m=>m.text)].filter(Boolean).join('\n');
            MW.S.ui.dirty=true;syncMedia();S.sel=S.media.find(m=>m.name===made.at(-1).name)||S.sel;
            MW.Dialogs.close();MW.emit('doc');MW.compileNow();render();MW.toast(`已新增 ${made.length} 项，可一次撤销`,'ok');
          }catch(e){status.textContent=e.message==='Failed to fetch'?'复制中断，请检查文件格式和本机服务后重试。':e.message;files.disabled=paths.disabled=false;count();}
        };
      }});
  }
  /* ---------------- 从资源管理器拖入文件：按当前媒体库分类校验并直接入库 ---------------- */
  const DROP_IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
  const DROP_AUDIO_EXTS = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'm4b', 'aac', 'opus', 'wma', 'aiff', 'aif'];
  const DROP_FONT_EXTS = ['ttf', 'otf'];
  const DROP_VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mov', 'mkv'];
  let fileDropHint = null;

  function dropFileExt(name) { return (String(name || '').split('.').pop() || '').toLowerCase(); }
  function fileDropRule(t) {
    if (!MW.S.doc) return { ok: false, message: '还没有打开工程，不能导入素材' };
    if (!t || t.kind !== 'media') return { ok: false, message: '请先在左侧媒体库打开要导入的分类（音频 / 立绘 / 背景等）再拖入文件' };
    if (t.type === 'Video') return { ok: true, video: true, editor: 'Video', label: '视频', exts: DROP_VIDEO_EXTS, acceptText: DROP_VIDEO_EXTS.map((x) => '.' + x).join(' / ') };
    const types = (EDITORS.find((e) => e.key === t.type)?.types || []).filter((x) => MEDIA_DEFAULTS[x]?.some(([k]) => k === 'filepath' || k === 'fontfile'));
    if (!types.length) return { ok: false, message: '位置类素材不支持拖入文件' };
    const first = (NEW_BUTTONS[t.type] || []).map((x) => x.t).find((x) => types.includes(x)) || types[0];
    const meta = TYPE_META[first] || {};
    const editor = meta.editor || t.type;
    let exts;
    if (editor === 'Audio') exts = DROP_AUDIO_EXTS;
    else if (editor === 'Text') exts = DROP_FONT_EXTS;
    else if (['Animation', 'Bubble', 'Background'].includes(editor)) exts = DROP_IMAGE_EXTS;
    else return { ok: false, message: '当前分类不支持拖入文件' };
    return { ok: true, target: first, editor, label: meta.label || t.type, exts, acceptText: exts.map((x) => '.' + x).join(' / ') };
  }
  function isExternalFilesDrag(e) {
    const dt = e && e.dataTransfer;
    if (!dt) return false;
    const types = Array.from(dt.types || []);
    if (types.includes('application/x-mw-asset') || types.includes('application/mw-tile')) return false;
    return types.includes('Files') || !!(dt.files && dt.files.length);
  }
  function showFileDropHint(info) {
    if (!fileDropHint || !fileDropHint.isConnected) {
      fileDropHint = document.createElement('div');
      fileDropHint.id = 'mwFileDropHint';
      fileDropHint.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);z-index:1000001;pointer-events:none;padding:10px 18px;border-radius:10px;font:14px/1.5 var(--font-ui,system-ui),sans-serif;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.28);max-width:min(760px,92vw);text-align:center;';
      fileDropHint.innerHTML = '<div data-hint-title style="font-weight:600"></div><div data-hint-sub style="font-size:12px;opacity:.88;margin-top:2px"></div>';
      document.body.appendChild(fileDropHint);
    }
    fileDropHint.style.background = info.ok ? 'rgba(31,111,235,.96)' : 'rgba(180,35,24,.96)';
    fileDropHint.querySelector('[data-hint-title]').textContent = info.ok ? `松开即可导入到「${info.label}」` : '不能导入到此位置';
    fileDropHint.querySelector('[data-hint-sub]').textContent = info.ok ? `只接受 ${info.acceptText}` : info.message;
    fileDropHint.style.display = '';
  }
  function hideFileDropHint() {
    if (fileDropHint && fileDropHint.isConnected) fileDropHint.remove();
    fileDropHint = null;
  }
  async function importDroppedVideos(rule, files) {
    const bad = [], good = [];
    for (const file of files) {
      const ext = dropFileExt(file.name);
      if (!ext || !rule.exts.includes(ext)) bad.push(file.name || '未命名文件'); else good.push(file);
    }
    if (bad.length) MW.toast(`格式不匹配，已拒绝：${bad.slice(0, 3).join('、')}${bad.length > 3 ? ` 等 ${bad.length} 个` : ''}。「${rule.label}」只接受 ${rule.acceptText}`, 'warn', 4600);
    if (!good.length) return;
    let done = 0; const failed = [];
    for (const file of good) {
      try { await MW.VideoLibrary.upload(file); done++; }
      catch (e) { failed.push(`${file.name}（${(e && e.message) || e}）`); }
    }
    if (done) { await refreshVideoList(true); render(); MW.toast(`已导入 ${done} 个视频`, 'ok', 2200); }
    if (failed.length) MW.toast(`部分视频导入失败：${failed.slice(0, 2).join('、')}${failed.length > 2 ? ` 等 ${failed.length} 个` : ''}`, 'warn', 4200);
  }
  async function importDroppedFiles(rule, files) {
    const doc = MW.S.doc;
    if (!doc) return;
    const accepted = [], rejected = [];
    for (const file of files) {
      const ext = dropFileExt(file.name);
      if (!ext || !rule.exts.includes(ext)) { rejected.push({ name: file.name || '未命名文件', why: '格式不匹配' }); continue; }
      if (file.size > 256 * 1024 * 1024) { rejected.push({ name: file.name, why: '超过 256 MB' }); continue; }
      if (rule.editor === 'Animation' || rule.editor === 'Bubble' || rule.editor === 'Background') {
        try { const bm = await createImageBitmap(file); bm.close(); }
        catch { rejected.push({ name: file.name, why: '图片内容无效' }); continue; }
      }
      if (MW.S.doc !== doc) { MW.toast('工程已切换，已取消本次拖入导入', 'warn', 3200); return; }
      try {
        const res = await fetch('/api/media/upload?name=' + encodeURIComponent(file.name), { method: 'POST', headers: { 'X-MW-Video': '1' }, body: file });
        const r = await res.json().catch(() => ({}));
        if (!res.ok || !r.ok) throw new Error((r.error && (r.error.message || r.error.code)) || ('复制失败（HTTP ' + res.status + '）'));
        accepted.push({ path: r.path, name: fileStem(file.name) });
      } catch (e) { rejected.push({ name: file.name, why: (e && e.message) || String(e) }); }
    }
    if (MW.S.doc !== doc) { MW.toast('工程已切换，已取消本次拖入导入', 'warn', 3200); return; }
    if (rejected.length) {
      const sample = rejected.slice(0, 3).map((x) => `${x.name}（${x.why}）`).join('、');
      const tail = rejected.length > 3 ? ` 等 ${rejected.length} 个` : '';
      const onlyFormat = rejected.every((x) => x.why === '格式不匹配');
      const msg = onlyFormat
        ? `格式不匹配，已拒绝：${sample}${tail}。「${rule.label}」只接受 ${rule.acceptText}`
        : `已跳过 ${rejected.length} 个文件：${sample}${tail}`;
      MW.toast(msg, 'warn', 4600);
    }
    if (!accepted.length) return;
    const used = new Set(S.media.map((m) => m.name));
    const made = accepted.map(({ path, name }) => {
      let n = name, base = name;
      for (let i = 2; used.has(n); i++) n = base + '_' + i;
      used.add(n);
      return makeMediaLine(rule.target, n, path);
    }).filter(Boolean);
    if (!made.length) return;
    MW.mark('拖入导入' + rule.label);
    doc.media = [String(doc.media || '').trimEnd(), ...made.map((m) => m.text)].filter(Boolean).join('\n');
    MW.S.ui.dirty = true;
    syncMedia();
    S.sel = S.media.find((m) => m.name === made.at(-1).name) || S.sel;
    MW.emit('doc');
    if (MW.compileNow) MW.compileNow();
    render();
    MW.toast(`已导入 ${made.length} 个「${rule.label}」素材`, 'ok', 2200);
  }
  function onFileDragOver(e) {
    if (!isExternalFilesDrag(e) || e.defaultPrevented) return;
    if (MW.S?.mode !== 'normal' || !root || !MW.S.ready) return;
    if (document.querySelector('#modalRoot.open')) return;
    const info = fileDropRule(activeTab());
    e.preventDefault();
    if (e.dataTransfer) { try { e.dataTransfer.dropEffect = info.ok ? 'copy' : 'none'; } catch (_) {} }
    showFileDropHint(info);
  }
  function onFileDrop(e) {
    if (!isExternalFilesDrag(e) || e.defaultPrevented) return;
    if (MW.S?.mode !== 'normal' || !root || !MW.S.ready) return;
    if (document.querySelector('#modalRoot.open')) return;
    e.preventDefault();
    hideFileDropHint();
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const info = fileDropRule(activeTab());
    if (!info.ok) return MW.toast(info.message, 'warn', 3600);
    if (MW.S.ui?.previewDoc || MW.Atelier?.practicing) return MW.toast('正在看示例画面或练习中，不能导入素材。请先切回自己的工程。', 'warn', 3400);
    void (info.video ? importDroppedVideos(info, files) : importDroppedFiles(info, files));
  }

  /** 官方容器 Ctrl+C：复制元素（不是属性；属性在 Alt+V / 右键里） */
  function copyElements() {
    const mediaTab = activeTab();
    if (!mediaTab || mediaTab.kind !== 'media') return false;
    const names = S.multi.length ? S.multi.slice() : (S.sel ? [S.sel.name] : []);
    if (!names.length) return false;
    const lines = String((MW.S.doc && MW.S.doc.media) || '').split('\n');
    S.clipMedia = names.map((n) => lines.find((l) => {
      const m = l.match(/^([^=]+?)\s*=/);
      return m && m[1].trim() === n;
    })).filter(Boolean);
    MW.toast(`已复制 ${S.clipMedia.length} 个素材（Ctrl+V 粘贴）`, 'ok', 1600);
    return true;
  }
  /** 官方容器 Ctrl+V：粘贴元素，重名自动加 _cp */
  function pasteElements() {
    const mediaTab = activeTab();
    if (!mediaTab || mediaTab.kind !== 'media' || !S.clipMedia.length) return false;
    if (MW.mark) MW.mark('粘贴素材');
    const doc = MW.S.doc;
    let add = [];
    S.clipMedia.forEach((line) => {
      const m = line.match(/^([^=]+?)\s*=/);
      if (!m) return;
      let base = m[1].trim() + '_cp';
      let name = base;
      const all = String(doc.media || '') + '\n' + add.join('\n');
      while (new RegExp('^\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=', 'm').test(all)) name += '_cp';
      add.push(line.replace(/^([^=]+?)\s*=/, name + ' = '));
    });
    if (!add.length) return false;
    doc.media = String(doc.media || '').replace(/\s*$/, '') + '\n' + add.join('\n');
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    const last = add[add.length - 1].match(/^([^=]+?)\s*=/);
    if (last) S.sel = S.media.find((x) => x.name === last[1].trim()) || S.sel;
    render();
    MW.toast(`已粘贴 ${add.length} 个素材`, 'ok', 1600);
    return true;
  }
  /* ===== 官方更名广播 Boardcast.py:rename_media =====
   * 实现在 Rust 内核（crates/kernel/src/boardcast.rs），前端只负责调用与提示。
   * 为什么不再本地字符串替换：原版按「类型 + 引用位置」定向改写，并走
   * MediaDef / RplGenLog 的解析→导出流程；本地全局替换容易误改同名子串，
   * 也会绕过原版白名单（此前虚构 Prop 类型就是这类错误）。
   */
  async function renameMedia(oldName, newName) {
    const doc = MW.S.doc;
    if (!doc || !newName || newName === oldName) return;
    if (/^\s|\s$|[=\r\n{}<>]/.test(newName)) return MW.toast('新名字不能包含等号、花括号、尖括号、换行或首尾空格；未做任何修改', 'warn', 3200);
    if (S.media.some((m) => m.name === newName)) return MW.toast('已有同名素材：' + newName + '；未做任何修改', 'warn', 3000);
    const followRename = () => {
      if (S.sel && S.sel.name === oldName) S.sel = { ...S.sel, name: newName };
      if (Array.isArray(S.multi)) S.multi = S.multi.map((n) => (n === oldName ? newName : n));
      if (Array.isArray(S.fixed)) S.fixed = S.fixed.map((n) => (n === oldName ? newName : n));
    };
    const mode = MW.Preferences?.current?.renameBroadcast || 'ask';
    const doBroadcast = mode === 'yes' || (mode === 'ask' && await MW.native.confirm(`是否将「${oldName}」→「${newName}」同步广播替换剧本、角色表和引用？\n选「取消」则仅更改媒体定义自身名称。`, '重命名广播'));
    if (!doBroadcast) {
      if (MW.mark) MW.mark('重命名媒体定义（不广播）');
      const re = new RegExp(`^(\\s*)${MW.escapeRe(oldName)}(\\s*=)`, 'm');
      doc.media = String(doc.media || '').replace(re, `$1${newName}$2`);
      MW.S.ui.dirty = true;
      followRename();
      syncMedia();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      MW.toast('已仅更新媒体定义名称（未广播引用）', 'ok');
      return;
    }
    const src = S.media.find((m) => m.name === oldName);
    const ty = src ? src.type : '';
    if (MW.mark) MW.mark('重命名素材并广播引用');
    let r;
    try {
      r = await MW.api.rename(doc, 'media', oldName, newName, { mediaType: ty });
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      MW.toast('更名失败：' + msg + (/未做任何修改/.test(msg) ? '' : '（未做任何修改）'), 'err', 4200);
      return;
    }
    doc.media = r.media;
    doc.rgl = r.rgl;
    doc.chars = r.chars;
    // 立绘映射（doc.portraits）是摸工坊扩展数据，原版没有，仍由前端维护
    let pCount = 0;
    Object.keys(doc.portraits || {}).forEach((k) => {
      const m = doc.portraits[k];
      Object.keys(m).forEach((d) => { if (m[d] === oldName) { m[d] = newName; pCount++; } });
    });
    MW.S.ui.dirty = true;
    followRename();
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    const c = r.counts || {};
    const mCount = c.mediadef || 0;
    const rCount = c.logfile || 0;
    const cCount = c.chartab || 0;
    const total = mCount + rCount + cCount + pCount;
    MW.toast('已重命名并广播 ' + total + ' 处引用（媒体' + mCount + ' · 剧本' + rCount + ' · 角色' + (cCount + pCount) + '）', 'ok', 2600);
  }

  /* ===== 官方 Alt+V 粘贴属性（GUI_Container.py:281-313 PasteAttributesDialog） =====
   * 复制源素材属性 → 列出改动项（可切换看全部）→ 勾选 → 写入全部选中目标。
   * 跨类型只写交集字段；不写 name/type/filepath（避免把身份和路径贴过去）。
   */
  const ATTR_SKIP = ['name', 'type', '__type', 'filepath', 'fontfile', 'eyepath', 'mouthpath', 'fg_path', 'bg_path', 'sub_icon'];
  /** 官方 attribute_table 的交集思路：只有目标类型也具备的字段才允许粘贴 */
  const ATTR_ALLOWED = {
    Pos: ['pos', 'label_color'], FreePos: ['pos', 'label_color'],
    PosGrid: ['pos', 'end', 'x_step', 'y_step', 'label_color'],
    BezierCurve: ['pos', 'control_left', 'control_right', 'anchor', 'frame_point', 'speed_formula', 'label_color'],
    Text: ['fontfile', 'fontsize', 'color', 'line_limit', 'label_color', 'fx_strokes', 'fx_shadow', 'fx_glow', 'fx_blend', 'fx_opacity'],
    StrokeText: ['fontfile', 'fontsize', 'color', 'line_limit', 'edge_color', 'edge_width', 'projection', 'label_color', 'fx_strokes', 'fx_shadow', 'fx_glow', 'fx_blend', 'fx_opacity'],
    RichText: ['fontfile', 'fontsize', 'color', 'line_limit', 'edge_color', 'edge_width', 'projection', 'scale', 'sub_key', 'sub_icon', 'label_color', 'fx_strokes', 'fx_shadow', 'fx_glow', 'fx_blend', 'fx_opacity'],
    HPLabel: ['fontfile', 'fontsize', 'color', 'marker', 'fg_path', 'bg_path', 'align', 'width', 'repeat', 'label_color'],
    Bubble: ['filepath', 'scale', 'Main_Text', 'Header_Text', 'pos', 'mt_pos', 'mt_rotate', 'ht_pos', 'ht_rotate', 'ht_target', 'align', 'vertical_align', 'head_align', 'line_distance', 'line_num_est', 'label_color'],
    Balloon: ['filepath', 'scale', 'Main_Text', 'Header_Text', 'pos', 'mt_pos', 'mt_rotate', 'ht_pos', 'ht_rotate', 'ht_target', 'align', 'vertical_align', 'head_align', 'line_distance', 'line_num_est', 'label_color'],
    DynamicBubble: ['filepath', 'scale', 'Main_Text', 'Header_Text', 'pos', 'mt_pos', 'mt_end', 'ht_pos', 'ht_target', 'fill_mode', 'fit_axis', 'line_distance', 'label_color'],
    ChatWindow: ['filepath', 'scale', 'sub_key', 'sub_Bubble', 'sub_Anime', 'sub_align', 'pos', 'sub_pos', 'sub_end', 'am_left', 'am_right', 'sub_distance', 'label_color'],
    Background: ['filepath', 'scale', 'pos', 'label_color'],
    Animation: ['filepath', 'scale', 'pos', 'tick', 'loop', 'label_color'],
    Sprite: ['filepath', 'eyepath', 'mouthpath', 'scale', 'pos', 'tick', 'blink_mean', 'blink_std', 'label_color'],
    Audio: ['filepath', 'volume', 'label_color'],
    BGM: ['filepath', 'volume', 'loop', 'label_color'],
  };
  function allowedFor(type) {
    return ATTR_ALLOWED[type] || ['pos', 'scale', 'filepath', 'label_color'];
  }
  function copyAttributes() {
    if (!S.sel) return MW.toast('先选中一个素材再复制属性', 'warn');
    if (S.multi.length > 1) return MW.toast('复制了多个对象，无法粘贴属性（官方限制）', 'warn');
    S.attrClip = { name: S.sel.name, type: S.sel.type, args: Object.assign({}, S.sel.args) };
    MW.toast('已复制「' + S.sel.name + '」的属性，Alt+V 粘贴', 'ok', 1800);
  }
  function pasteAttributes() {
    const clip = S.attrClip;
    if (!clip) return MW.toast('没有复制的对象，无法粘贴属性', 'warn');
    const targets = S.multi.length ? S.media.filter((m) => S.multi.indexOf(m.name) >= 0) : (S.sel ? [S.sel] : []);
    if (!targets.length) return MW.toast('先选中要粘贴到的素材', 'warn');
    if (targets.length > 1 && clip.name && targets.some((m) => m.name === clip.name)) {
      // 官方：目标多选时允许，源本身也在其中则跳过自身字段覆盖提示
    }
    const srcAllowed = allowedFor(clip.type);
    const keys = Object.keys(clip.args).filter((k) => ATTR_SKIP.indexOf(k) < 0
      && srcAllowed.indexOf(k) >= 0
      && targets.every((t) => allowedFor(t.type).indexOf(k) >= 0));
    if (!keys.length) return MW.toast('源素材与目标类型没有可粘贴的交集字段', 'warn');
    const diff = keys.filter((k) => targets.every((m) => JSON.stringify(m.args[k]) !== JSON.stringify(clip.args[k])));
    S.attrDlg = { keys, diff, onlyDiff: true, checked: (diff.length ? diff : keys).slice(), targets: targets.map((m) => m.name) };
    render();
  }
  function attrDialogHTML() {
    const d = S.attrDlg;
    if (!d) return '';
    const list = d.onlyDiff ? d.diff : d.keys;
    const rows = list.map((k) => `<label class="attr-opt"><input type="checkbox" data-attr-key="${esc(k)}" ${d.checked.indexOf(k) >= 0 ? 'checked' : ''}>
      <span>${esc(k)}</span><code>${esc(ser(d.targets.length ? S.media.find((m) => m.name === d.targets[0]).args[k] : '') ).slice(0, 22)} → ${esc(ser(d.keys.indexOf(k) >= 0 ? (S.attrClip.args[k]) : '')).slice(0, 22)}</code></label>`).join('');
    return `<div class="attr-mask" data-act="attrClose"></div><div class="attr-dlg" role="dialog" aria-label="粘贴属性">
      <div class="attr-head"><b>粘贴属性</b><span>${d.targets.length} 个目标</span><button data-act="attrClose" aria-label="关闭">×</button></div>
      <div class="attr-tools"><label><input type="checkbox" id="attrOnlyDiff" ${d.onlyDiff ? 'checked' : ''}> 只看改动项（${d.diff.length}）</label>
        <button data-act="attrAll">全选</button><button data-act="attrNone">全不选</button></div>
      <div class="attr-list">${rows || '<div class="attr-empty">没有差异项，点「只看改动项」取消勾选可查看全部</div>'}</div>
      <div class="attr-foot"><span>来源：${esc(S.attrClip.name)}</span><span class="sp"></span>
        <button data-act="attrClose">取消</button><button class="primary" data-act="attrApply">粘贴 ${d.checked.length} 项</button></div>
    </div>`;
  }
  function applyAttributes() {
    const d = S.attrDlg;
    if (!d) return;
    if (!d.checked.length) return MW.toast('没有勾选任何属性', 'warn');
    let n = 0;
    d.targets.forEach((name) => {
      const patch = {};
      d.checked.forEach((k) => { patch[k] = S.attrClip.args[k]; });
      if (Object.keys(patch).length) { patchMedia(name, patch, '粘贴属性'); n++; }
    });
    S.attrDlg = null; S.multi = [];
    render();
    MW.toast('已把 ' + d.checked.length + ' 项属性粘贴到 ' + n + ' 个素材', 'ok', 2200);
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
  function activateScript(ep){
    const id='script-'+ep;
    if(!S.tabs.some(t=>t.id===id))S.tabs.push({id,kind:'script',ep});
    S.active=id;S.lineSel=MW.S.selection.line;S.sel=S.selDiff=null;
    if(MW.S.mode==='normal' && ep) MW.emit('script-selected',{episode:ep});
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

  /** 粘贴属性对话框：浮层挂 body，避免被工作区 overflow 裁剪 */
  function bindAttrDialog() {
    let box = document.getElementById('attrDlgHost');
    if (!box) {
      box = document.createElement('div');
      box.id = 'attrDlgHost';
      box.style.cssText = 'position:fixed;inset:0;z-index:9000;pointer-events:none';
      document.body.appendChild(box);
    }
    if (!S.attrDlg) { box.innerHTML = ''; box.style.pointerEvents = 'none'; box.hidden = true; return; }
    box.hidden = false;
    box.style.pointerEvents = 'auto';
    box.innerHTML = attrDialogHTML();
    const d = S.attrDlg;
    box.querySelectorAll('[data-attr-key]').forEach((cb) => {
      cb.onchange = () => {
        const k = cb.dataset.attrKey;
        if (cb.checked) { if (d.checked.indexOf(k) < 0) d.checked.push(k); }
        else d.checked = d.checked.filter((x) => x !== k);
        const btn = box.querySelector('[data-act="attrApply"]');
        if (btn) btn.textContent = '粘贴 ' + d.checked.length + ' 项';
      };
    });
    const od = box.querySelector('#attrOnlyDiff');
    if (od) od.onchange = () => {
      d.onlyDiff = od.checked;
      d.checked = (d.onlyDiff ? d.diff : d.keys).slice();
      bindAttrDialog();
    };
    box.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const a = b.dataset.act;
        if (a === 'attrClose') { S.attrDlg = null; bindAttrDialog(); }
        else if (a === 'attrAll') { d.checked = (d.onlyDiff ? d.diff : d.keys).slice(); bindAttrDialog(); }
        else if (a === 'attrNone') { d.checked = []; bindAttrDialog(); }
        else if (a === 'attrApply') applyAttributes();
      };
    });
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

  function charGroups(unfiltered = false) {
    // 官方来源：CharTable（chars TSV），portraits 只作兼容补充
    const map = new Map();
    const push = (name, diff, color) => {
      let g = map.get(name);
      if (!g) { g = { name, color: color || 'var(--fg-disabled)', diffs: [] }; map.set(name, g); }
      if (diff && g.diffs.indexOf(diff) < 0) g.diffs.push(diff);
      if (color) g.color = color;
    };
    charsRows().forEach((r) => { if (r.Name) push(r.Name, r.Subtype || 'default'); });
    const list = (MW.S.summary && MW.S.summary.characters) || [];
    list.forEach((c) => { if (c.name) push(c.name, c.subtype || 'default', c.color); });
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    Object.keys(p).forEach((name) => { push(name, null); Object.keys(p[name] || {}).forEach((d) => push(name, d)); });
    let out = Array.from(map.values());
    const q = (S.charQ || '').trim().toLowerCase();
    if (!unfiltered && q) out = out.filter((g) => g.name.toLowerCase().includes(q));
    return out;
  }
  function diffsOf(name) {
    const rows = charsRows().filter((r) => r.Name === name).map((r) => r.Subtype || 'default');
    if (rows.length) return rows;
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    return Object.keys(p[name] || {});
  }

  /* ===== CharTable 写回由 features/echo-normal/char-ops.js 提供 ===== */
  /** 官方改 Animation/Bubble 列后，把立绘路径同步到 portraits（舞台渲染用） */
  function setCharMedia(name, subtype, key, mediaName) {
    setCharCell(name, subtype, key, mediaName || 'NA');
    if (key === 'Animation') {
      const m = S.media.find((x) => x.name === mediaName);
      if (m && m.args.filepath) {
        if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
        MW.S.doc.portraits[name][subtype || 'default'] = m.args.filepath;
      }
    }
  }
  function portraitOf(name, diff) {
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    const m = p[name] || {};
    return m[diff] || m.default || m[Object.keys(m)[0]] || '';
  }
  function animMediaOf(name, diff) {
    const n = animNameOf(name, diff);
    if (n) { const m = S.media.find((x) => x.name === n); if (m) return m; }
    const p = portraitOf(name, diff);
    if (p) {
      const m = S.media.find((x) => x.type === 'Animation' && String(x.args.filepath || '') === p);
      if (m) return m;
    }
    const cands = [name + '_' + diff, name + '_' + (diff || 'default'), name];
    for (const c of cands) {
      const m = S.media.find((x) => x.name === c && x.type === 'Animation');
      if (m) return m;
    }
    return null;
  }
  /** 角色表：Name Subtype Animation Bubble PitchRate SpeechRate Voice 显示名 */
  function charsRows() {
    const text = (MW.S.doc && MW.S.doc.chars) || '';
    const all = String(text).split('\n').map((l) => l.split('\t'));
    if (!all.length) return [];
    const head = all.shift().map((h) => h.trim());
    return all.filter((r) => r.length > 2).map((r) => {
      const o = {};
      head.forEach((h, i) => { o[h] = (r[i] == null ? '' : String(r[i])).trim(); });
      return o;
    });
  }
  function charField(name, subtype, key) {
    const hit = charsRows().find((r) => r.Name === name && (r.Subtype || 'default') === (subtype || 'default'));
    return hit ? hit[key] : '';
  }
  function animNameOf(name, diff) {
    const rows = charsRows();
    const pick = (r) => (r && r.Animation && r.Animation !== 'NA' ? r.Animation : '');
    const hit = rows.find((r) => r.Name === name && r.Subtype === diff);
    if (pick(hit)) return pick(hit);
    const def = rows.find((r) => r.Name === name && (!r.Subtype || r.Subtype === 'default'));
    if (pick(def)) return pick(def);
    const any = rows.find((r) => r.Name === name);
    return pick(any);
  }
  function scrollCharToActive() {
    const box = root.querySelector('#enChars');
    if (!box) return;
    const grp = root.querySelector('.en-cgroup.active');
    if (!grp) return;
    const r1 = grp.getBoundingClientRect();
    const r2 = box.getBoundingClientRect();
    if (r1.top < r2.top) box.scrollTop -= (r2.top - r1.top) + 6;
    else if (r1.bottom > r2.bottom) box.scrollTop += (r1.bottom - r2.bottom) + 6;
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

  /* ---------------- 视频素材页（与其它媒体页共用三栏结构） ---------------- */
  function refreshVideoList(force=false){
    if(S.videoPending && !force) return S.videoPending;
    S.videoPending = MW.VideoLibrary.load(force).then(list => {
      S.videos = list || []; S.videoDoc = MW.S.doc; S.videoPending = null;
      const fresh = new Set(S.videos.map((v) => v.path));
      for (const k of Object.keys(S.videoKeyDraft)) if (!fresh.has(k)) delete S.videoKeyDraft[k];
      if (activeTab()?.type === 'Video' && root) render();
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
    const wrap = root && root.querySelector('.en-video-keyview');
    if (wrap) wrap.dataset.videoBg = mode;
    if (root) root.querySelectorAll('button[data-video-bg]').forEach((b) => {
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
    const wrap = root && root.querySelector('.en-video-keyview');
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
    return `${toolbarHTML(t, list.length, '搜索' + ed.label + '名…')}
      <div class="en-grid-wrap">
        <div class="en-grid">
          ${list.length ? list.map((m, i) => cardHTML(m, i, t)).join('') : (MW.UIState ? MW.UIState.emptyHTML({ icon: 'library-big', title: '这个分类下没有材料', hint: '可以在左侧切换分类，或导入新的素材。', className: 'en-empty' }) : '<div class="en-empty">这个分类下没有材料</div>')}
        </div>
      </div>`;
  }

  // 以角色名 + 差分名标识卡片，避免排序后套用到另一行。
  let pickedDiffs = new Set(), diffAnchor = '', pickDoc = null, pickTable = '';
  let diffClip = null, diffAttr = null;
  const diffId = (name,diff) => JSON.stringify([name,diff]);
  function syncDiffSelection() {
    if(pickDoc===MW.S.doc && pickTable===MW.S.doc?.chars)return;
    pickedDiffs.clear(); diffAnchor=''; pickDoc=MW.S.doc; pickTable=pickDoc?.chars;
  }
  function pickDiff(name,index,e) {
    syncDiffSelection();
    const list=diffsOf(name), diff=list[index]||'default', key=diffId(name,diff);
    const add=e.ctrlKey||e.metaKey, start=list.findIndex(d=>diffId(name,d)===diffAnchor);
    if(!add)pickedDiffs.clear();
    if(e.shiftKey && start>=0){
      for(let n=Math.min(start,index);n<=Math.max(start,index);n++)pickedDiffs.add(diffId(name,list[n]));
    }else{
      if(add && pickedDiffs.has(key))pickedDiffs.delete(key);else pickedDiffs.add(key);
      diffAnchor=key;
    }
    S.selDiff={name,diff}; S.sel=animMediaOf(name,diff); render();
    root.querySelector(`[data-diffcard="${index}"]`)?.focus({preventScroll:true});
  }
  function batchCharacters(name) {
    syncDiffSelection();
    MW.DiffBatch.open(name,pickedDiffs,S.media,()=>{pickedDiffs.clear();diffAnchor='';render();});
  }
  function selectedDiffList(name) {
    syncDiffSelection();
    const list = diffsOf(name);
    const picked = list.filter((d) => pickedDiffs.has(diffId(name, d)));
    if (picked.length) return picked;
    const cur = S.selDiff && S.selDiff.name === name ? S.selDiff.diff : (list[0] || 'default');
    return cur ? [cur] : [];
  }
  function diffRowOf(name, diff) {
    return charsRows().find((x) => x.Name === name && (x.Subtype || 'default') === diff) || null;
  }
  function copyDiffRows(name) {
    const list = selectedDiffList(name);
    if (!list.length) return;
    const head = charTableHead();
    const rows = list.map((d) => {
      const r = diffRowOf(name, d) || {};
      const cells = {};
      head.forEach((h) => { cells[h] = r[h] == null ? '' : r[h]; });
      return { diff: d, cells, portrait: portraitOf(name, d) || '' };
    });
    diffClip = { name, rows };
    diffAttr = {};
    head.forEach((h) => { if (h !== 'Name' && h !== 'Subtype') diffAttr[h] = rows[0].cells[h] == null ? '' : rows[0].cells[h]; });
    MW.toast(`已复制 ${rows.length} 个角色差分`, 'ok', 1500);
  }
  function pasteDiffRows(name, anchorDiff, ahead = false) {
    if (!diffClip || !diffClip.rows || !diffClip.rows.length) return MW.toast('没有可粘贴的角色差分', 'warn');
    const lines = charTableLines();
    const head = ensureCharHead(lines);
    const ni = Math.max(0, head.indexOf('Name')), si = Math.max(0, head.indexOf('Subtype'));
    const used = new Set(diffsOf(name));
    const copies = diffClip.rows.map((row) => {
      const base = String(row.diff || '新差分');
      let sub = base;
      while (used.has(sub)) sub = `${sub}_cp`;
      used.add(sub);
      const cells = head.map((h) => {
        if (h === 'Name') return name;
        if (h === 'Subtype') return sub;
        const v = row.cells && row.cells[h];
        if (v != null && v !== '') return String(v);
        return h === 'Animation' || h === 'Bubble' || h === 'Voice' ? 'NA' : (h === 'SpeechRate' || h === 'PitchRate' ? '0' : 'init');
      });
      return { sub, row: cells.join('\t'), portrait: row.portrait || '' };
    });
    let at = lines.length;
    if (anchorDiff) {
      const idx = lines.findIndex((l, i) => {
        if (i === 0) return false;
        const c = l.split('\t');
        return (c[ni] || '') === name && (c[si] || 'default') === anchorDiff;
      });
      if (idx >= 0) at = ahead ? idx : idx + 1;
    }
    if (MW.mark) MW.mark('粘贴角色差分');
    lines.splice(at, 0, ...copies.map((c) => c.row));
    commitChars(lines);
    copies.forEach((c) => {
      if (!c.portrait) return;
      if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
      MW.S.doc.portraits[name][c.sub] = c.portrait;
    });
    syncDiffSelection(); pickedDiffs.clear(); diffAnchor = '';
    const first = copies[0];
    S.selDiff = { name, diff: first.sub };
    S.sel = animMediaOf(name, first.sub);
    render();
    MW.toast(`已粘贴 ${copies.length} 个角色差分${ahead ? '（上方）' : ''}`, 'ok', 1500);
  }
  function pasteDiffAttrs(name, targets) {
    if (!diffAttr) return MW.toast('没有可粘贴的属性（先复制一个角色差分）', 'warn');
    const list = (targets && targets.length ? targets : selectedDiffList(name));
    if (!list.length) return;
    const lines = charTableLines();
    const head = ensureCharHead(lines);
    const ni = Math.max(0, head.indexOf('Name')), si = Math.max(0, head.indexOf('Subtype'));
    let changed = 0;
    for (const d of list) {
      const idx = lines.findIndex((l, i) => {
        if (i === 0) return false;
        const c = l.split('\t');
        return (c[ni] || '') === name && (c[si] || 'default') === d;
      });
      if (idx < 0) continue;
      const cells = lines[idx].split('\t');
      while (cells.length < head.length) cells.push('');
      head.forEach((h, ci) => {
        if (h === 'Name' || h === 'Subtype') return;
        if (Object.prototype.hasOwnProperty.call(diffAttr, h)) cells[ci] = diffAttr[h];
      });
      lines[idx] = cells.join('\t');
      changed++;
    }
    if (!changed) return;
    if (MW.mark) MW.mark('粘贴差分属性');
    commitChars(lines);
    render();
    MW.toast(`已粘贴属性到 ${changed} 个角色差分`, 'ok', 1500);
  }
  async function deleteDiffs(name, targets) {
    let diffs = (targets && targets.length ? targets : selectedDiffList(name)).slice();
    if (diffs.includes('default')) {
      MW.toast('无法删除default差分！', 'warn');
      diffs = diffs.filter((d) => d !== 'default');
    }
    if (!diffs.length) return;
    const leftCount = diffsOf(name).length - diffs.length;
    const msg = diffs.length === 1 ? `删除角色差分「${name}.${diffs[0]}」？` : `删除 ${diffs.length} 个角色差分（${diffs.join('、')}）？`;
    if (!await MW.native.confirm(msg + (leftCount <= 0 ? '\n这是该角色最后一个差分，删除后角色会一起消失。' : ''), '删除角色差分')) return;
    let ok = 0;
    for (const d of diffs) if (deleteCharOrDiff(name, d, false)) ok++;
    if (!ok) return;
    syncDiffSelection(); pickedDiffs.clear(); diffAnchor = '';
    const left = diffsOf(name);
    S.selDiff = left.length ? { name, diff: left[0] } : null;
    S.sel = left.length ? animMediaOf(name, left[0]) : null;
    render();
    MW.toast(`已删除 ${ok} 个角色差分`, 'ok', 1600);
  }
  function sortDiffs(name, by) {
    const rows = charsRows().filter((r) => r.Name === name);
    if (rows.length < 2) return;
    const fieldOf = (r) => {
      if (by === 'Animation' || by === 'Bubble' || by === 'Voice') return String(r[by] || '');
      return String(r.Subtype || '');
    };
    const sorted = rows.slice().sort((a, b) => fieldOf(a).localeCompare(fieldOf(b), 'zh-Hans-CN'));
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = Math.max(0, head.indexOf('Name'));
    const si = Math.max(0, head.indexOf('Subtype'));
    const positions = [];
    const bySub = new Map();
    lines.slice(1).forEach((l, i) => {
      const c = l.split('\t');
      if ((c[ni] || '') === name) {
        positions.push(i + 1);
        bySub.set(c[si] || 'default', l);
      }
    });
    const ordered = sorted.map((r) => bySub.get(r.Subtype || 'default')).filter(Boolean);
    if (ordered.length !== positions.length) return;
    positions.forEach((pos, k) => { lines[pos] = ordered[k]; });
    if (MW.mark) MW.mark('角色差分排序');
    commitChars(lines);
    render();
    const label = { name: '名称', Animation: '立绘', Bubble: '气泡', Voice: '语音' }[by] || '名称';
    MW.toast(`已按${label}排序`, 'ok', 1500);
  }
  function openDiffMenu(e, name, diff) {
    syncDiffSelection();
    const key = diffId(name, diff);
    if (!pickedDiffs.has(key)) {
      pickedDiffs.clear();
      pickedDiffs.add(key);
      diffAnchor = key;
    }
    S.selDiff = { name, diff };
    S.sel = animMediaOf(name, diff);
    render();
    const targets = selectedDiffList(name);
    const x = e.clientX, y = e.clientY;
    // 应用统一右键菜单（showContext），条目对齐回声工坊并保留本应用原有功能。
    const sortMenu = (sx, sy) => MW.showContext(sx, sy, [
      { label: '按名称', icon: 'filter', action: () => sortDiffs(name, 'name') },
      { label: '按立绘', icon: 'filter', action: () => sortDiffs(name, 'Animation') },
      { label: '按气泡', icon: 'filter', action: () => sortDiffs(name, 'Bubble') },
      { label: '按语音', icon: 'filter', action: () => sortDiffs(name, 'Voice') },
    ]);
    const menu = [
      { label: '插入该差分', icon: 'plus', action: () => doApplyDiff() },
      { label: '复制语法', icon: 'code', action: () => copyText(diffSyntax()) },
      { sep: true },
      { label: '全选', icon: 'list-checks', kbd: 'Ctrl+A', action: () => { syncDiffSelection(); for (const d of diffsOf(name)) pickedDiffs.add(diffId(name, d)); render(); } },
      { label: '删除', icon: 'trash', danger: true, kbd: 'Del', action: () => { void deleteDiffs(name, targets); } },
      { sep: true },
      { label: '复制', icon: 'copy', kbd: 'Ctrl+C', action: () => copyDiffRows(name) },
      { label: '粘贴', icon: 'note', kbd: 'Ctrl+V', disabled: !diffClip, action: () => pasteDiffRows(name, diff, false) },
      { label: '粘贴（上方）', icon: 'arrow-up', disabled: !diffClip, action: () => pasteDiffRows(name, diff, true) },
      { label: '粘贴属性', icon: 'copy', kbd: 'Alt+V', disabled: !diffAttr, action: () => pasteDiffAttrs(name, targets) },
      { sep: true },
      { label: '保存', icon: 'save', kbd: 'Ctrl+S', action: () => MW.saveProject() },
      { sep: true },
      { label: '排序', icon: 'filter', action: () => sortMenu(Math.min(x + 160, window.innerWidth - 230), y) },
      { sep: true },
      { label: '新增角色差分', icon: 'user', action: () => act('newDiff') },
      { label: '删除角色', icon: 'trash', danger: true, action: () => act('delChar') },
    ];
    MW.showContext(x, y, menu);
  }
  function newEpisode(){
    const owner=MW.S.doc,src=MW.S.source,bundle=MW.S.localBundle;
    MW.Dialogs.open({title:'新增剧本',sub:'沿用当前角色和媒体，另起一集。不会自动改写原工程。',body:'<label>剧集名<input class="input" id="episodeName" maxlength="80" placeholder="例如：第二集 · 归途"></label>',footer:'<button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="episodeCreate">新建工作稿</button>',mount(box){
      const input=box.querySelector('#episodeName');input.focus();const create=box.querySelector('#episodeCreate');
      input.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')create.click();};
      create.onclick=async()=>{
        const curEp=MW.currentEpisode?.()||'';
        const ep=input.value.trim();if(!ep||MW.S.episodes?.includes(ep)||ep===curEp||ep===src?.episode||/[\r\n\t]/.test(ep))return MW.toast('请使用未占用的剧集名','warn');
        if(owner!==MW.S.doc||!await MW.confirmReplace())return;
        const doc=structuredClone(owner);doc.rgl='#s '+ep+'\n';doc.overrides.lines={};if(!src?.path&&!bundle?.name)doc.meta.name=ep;
        const hasBundle=!!bundle?.name,keepRef=!!(src?.path||hasBundle);
        create.disabled=true;
        try{const r=await MW.replaceProject(()=>({doc,name:bundle?.name||'',episode:ep,sourcePath:src?.path,mediaSource:bundle?.path||src?.path||undefined,bundle:hasBundle,episodes:[...(MW.S.episodes||[]),ep]}),{dirty:true,source:!!src?.path&&!hasBundle,keepSource:keepRef});if(!r)return;
          if(src?.path)MW.S.source.draft=true;
          MW.Dialogs.close();if(keepRef)activateScript(ep);else openTab({id:'script-current',kind:'script',ep:''});render();
          MW.toast(hasBundle?'新剧本已建立，保存后将写入当前工程包。':src?.path?'工作稿已建立。导出回声工程并确认后才会写入新集。':'已建立独立工作稿，请保存副本');
        }catch(e){MW.toast(e.message,'err');}finally{create.disabled=false;}
      };
    }});
  }
  function charBody(t) {
    const diffs = diffsOf(t.name);
    const list = diffs.length ? diffs : ['default'];
    return `<div class="en-toolbar">
      <span class="en-crumb">角色 <b>${esc(t.name)}</b> · ${list.length} 个差分</span>
      <button class="en-swap" data-act="batchDiff">批量 / 排序</button>
      <button class="en-swap" data-act="allDiffs">跨角色总表${pickedDiffs.size?` · ${pickedDiffs.size}`:''}</button>
      <button class="en-swap" data-act="charPortrait" title="在专业模式里配置差分立绘">立绘映射</button>
    </div>
      <div class="en-grid-wrap">
        <div class="en-grid en-grid-diffs">
          ${list.map((d, i) => diffCardHTML(t.name, d, i)).join('')}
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
  function diffCardHTML(name, diff, i) {
    const am = animMediaOf(name, diff);
    const rawSource = am?.args?.filepath || portraitOf(name, diff) || '';
    const p = displayImage(rawSource, { name, diff });
    const composite = spriteCompositeHTML(am, rawSource, 'loading="lazy" onerror="this.style.display=\'none\'"', { name, diff });
    const selected=pickedDiffs.has(diffId(name,diff));
    const sel = selected || (!pickedDiffs.size && S.selDiff?.name===name && S.selDiff.diff===diff) ? 'sel' : '';
    // 对齐回声工坊角色表：绿色标题条 + 立绘/气泡/语音信息行，左侧保留差分缩略图
    const anim = charField(name, diff, 'Animation') || 'NA';
    const bubble = charField(name, diff, 'Bubble') || 'NA';
    const voice = charField(name, diff, 'Voice') || 'NA';
    const rate = charField(name, diff, 'SpeechRate') || '0';
    const voiceShown = voice === 'NA' ? 'NA' : `${voice}|${rate}`;
    return `<button class="en-card en-diff-card ${sel}" data-diffcard="${i}" aria-pressed="${selected}" title="${esc(name)}.${esc(diff)} · Ctrl 加选 · Shift 连选 · Ctrl+A 全选本角色 · 右键打开功能菜单">${selected?'<span class="diff-tick">✓</span>':''}
      <div class="en-diff-thumb">${composite || (p ? MW.imgAttrs(p, '', 'loading="lazy" onerror="this.style.display=\'none\'"') : `<div class="ph">${icon('user')}</div>`)}</div>
      <div class="en-diff-main">
        <div class="head en-card-head en-diff-head"><span class="en-card-title">${esc(name)}.${esc(diff)}</span></div>
        <div class="en-diff-info">
          <div class="en-diff-row"><span class="en-diff-k">立绘：</span><span class="en-diff-v" title="${esc(anim)}">${esc(anim)}</span></div>
          <div class="en-diff-row"><span class="en-diff-k">气泡：</span><span class="en-diff-v" title="${esc(bubble)}">${esc(bubble)}</span></div>
          <div class="en-diff-row"><span class="en-diff-k">语音：</span><span class="en-diff-v" title="${esc(voiceShown)}">${esc(voiceShown)}</span></div>
        </div>
      </div>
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
  function bubbleTestTextHTML(obj) {
    const geom=bubbleGeometry(obj);
    if(!geom)return '';
    const unit='测试文本';
    function layer(b,slot,count){
      const fs=b.fontSize,limit=Math.min(4096,Math.max(1,b.lineLimit));
      const ld=b.lineDistance,est=b.lineNumEst;
      let body='';
      for(let i=0;i<count;i++){
        const n=Math.max(1,Math.floor(limit*(count-i)/count));
        const sample=b.mainHpStyle?`${i+5}/${count+5}`:unit.repeat(Math.ceil(n/unit.length)).slice(0,n);
        body+=`<div style="opacity:0">${esc(sample)}</div>`;
      }
      const style=`left:${b.textX}px;top:${b.textY}px;width:${fs*limit}px;height:${fs*ld*est}px;font-size:${fs}px;line-height:${fs*ld}px;transform:rotate(${b.textRotate||0}deg)`;
      return `<div class="cv-bubble-text" data-slot="${slot}" data-type-plan="${esc(JSON.stringify(b))}" style="${esc(style)}">${body}</div>`;
    }
    const {font,fontSize,lineLimit,lineDistance,lineNumEst,align,verticalAlign,textX,textY,textRotate,textColor,textStyle,mainHpStyle}=geom;
    const main={shape:'none',font,fontSize,lineLimit,lineDistance,lineNumEst,align,verticalAlign,textX,textY,textRotate,textColor,textStyle,mainHpStyle};
    let out=layer(main,'main',Math.min(256,Math.max(1,Math.floor(lineNumEst)-1)));
    geom.headers.forEach((h,i)=>{
      out+=layer({...MW.Stage.headerBubble(h,geom),textX:h.x,textY:h.y,textRotate:h.rotate,
        textStyle:h.textStyle,textColor:h.color,lineNumEst:1,mainHpStyle:h.hpStyle},i,1);
    });
    return out;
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
      if (hasImg) {
        // 回声 Bubble.load_image 只缩放底图，mt_pos/ht_pos 与字号保持绝对像素（不随 scale 缩放）。
        const sc = Math.max(0.001, bubbleGeometry(obj)?.imageScale ?? (Number(a.scale)||1));
        return `<div class="cv-bubble-preview" style="width:0;height:0">${MW.imgAttrs(path, '', `draggable="false" style="position:absolute;left:0;top:0;transform:scale(${sc});transform-origin:0 0"`)}${bubbleTestTextHTML(obj)}</div>`;
      }
      const geom=bubbleGeometry(obj);
      if(geom&&geom.shape!=='none'&&!geom.image){
        return `<div style="position:relative;width:${geom.w}px;height:${geom.h}px"><canvas data-native-bubble="${esc(JSON.stringify(geom))}"></canvas></div>`;
      }
      // 回声 Bubble(filepath=None/'empty'/内置色键)：全透明 1920×1080 底，只绘制测试文本。
      return `<div class="cv-bubble-preview cv-bubble-empty" style="width:${W}px;height:${H}px">${bubbleTestTextHTML(obj)}</div>`;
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

  /* ===== 官方字段控件（GUI_ElementEdit：数值/下拉/色块/文件/复选） ===== */
  const LABEL_COLORS = MW.EchoLabels?.keys ? MW.EchoLabels.keys() : ['Violet', 'Iris', 'Caribbean', 'Lavender', 'Cerulean', 'Forest', 'Rose', 'Mango', 'Purple', 'Blue', 'Teal', 'Magenta', 'Tan', 'Green', 'Brown', 'Yellow'];
  function labelColorRow(value) {
    const hit = MW.EchoLabels?.resolve ? MW.EchoLabels.resolve(value) : null;
    const shown = hit || (MW.EchoLabels?.resolve ? MW.EchoLabels.resolve('Lavender') : null);
    const cur = shown ? shown.key : (value || 'Lavender');
    const opts = MW.EchoLabels?.options ? MW.EchoLabels.options() : LABEL_COLORS.map((k) => ({ v: k, t: k }));
    const dotStyle = shown ? `background:${shown.hex}` : '';
    const dotTitle = shown ? `${shown.zh}（${shown.key}）${hit ? '' : ' · 默认'}` : cur;
    return `<div class="en-row"><label>标色</label>
      <div class="en-lbl-wrap"><i class="en-lbl-dot" style="${dotStyle}" title="${esc(dotTitle)}"></i>
      <select class="en-select" data-set="label_color" data-kind="str" title="选择回声工坊 16 色标签，整条卡片标题会同步着色">
        ${opts.map((o) => `<option value="${esc(o.v)}" ${String(o.v) === String(cur) ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}
      </select></div></div>`;
  }
  function selectRow(label, key, value, options, kind) {
    const cur = value == null ? '' : String(value);
    return `<div class="en-row"><label>${esc(label)}</label>
      <select class="en-select" data-set="${esc(key)}" data-kind="${esc(kind || 'str')}">
        ${options.map((o) => {
          const v = typeof o === 'object' ? o.v : o;
          const t = typeof o === 'object' ? o.t : o;
          return `<option value="${esc(v)}" ${String(v) === cur ? 'selected' : ''}>${esc(t)}</option>`;
        }).join('')}
      </select></div>`;
  }
  function boolRow(label, key, value) {
    return selectRow(label, key, value === true ? 'true' : 'false', [{ v: 'true', t: '是' }, { v: 'false', t: '否' }], 'bool');
  }
  function refRow(label, key, value, type, allowNone) {
    const opts = [];
    if (allowNone) opts.push({ v: '', t: '（无）' });
    S.media.filter((m) => !type || m.type === type).forEach((m) => opts.push({ v: '$' + m.name, t: m.name }));
    return selectRow(label, key, value == null ? '' : String(value), opts, 'ref');
  }
  function listRow(label, key, value) {
    const n = Array.isArray(value) ? value.length : 0;
    const txt = Array.isArray(value) ? `[${value.map((x) => Array.isArray(x) ? '(' + x.join(',') + ')' : (x === null ? 'None' : x)).join(', ')}]` : String(value == null ? '（无）' : value);
    return row(label, n ? `${n} 项 · ${txt}` : '（空）', [btn('编辑', `editList:${key}`)]);
  }
  function normalizePropertyPath(raw) {
    let v = MW.cleanPath ? MW.cleanPath(raw) : String(raw == null ? '' : raw).trim();
    v = v.replace(/^["'“”]+|["'“”]+$/g, '').trim();
    return v.replace(/\\/g, '/');
  }
  function pathRow(label, key, value) {
    const v = value ? String(value) : '';
    // 路径值本身可点击 inline 编辑（支持直接粘贴带引号的 Windows 路径）；「选择」按钮直接弹资源管理器。
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" data-val-act="path:${esc(key)}" data-copy-val="${esc(v)}" title="${esc(v || '（无）')}（点击修改 · Alt+点击复制）">${esc(v || '（无）')}</div>
      ${btn('选择', `pickFile:${key}`)}</div>`;
  }
  function iconListRow(label, key, value) {
    const arr = Array.isArray(value) ? value : [];
    const txt = arr.length ? `${arr.length} 个文件 · ${arr.map(String).join('，')}` : '（空）';
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" data-copy-val="${esc(txt)}" title="${esc(txt)}（点击复制）">${esc(txt)}</div>
      <button class="mini" data-edit="pickIconFiles:${esc(key)}">选择</button></div>`;
  }
  function colorRow(label, key, value) {
    return row(label, fmtColor(value), [btn('选择', `pickRGBA:${key}`)]);
  }
  function posRow(label, key, value) {
    return row(label, fmtPos(value), [btn('选择', `pickPos:${key}`)]);
  }

  /* ---------------- 文字混合选项（对齐 Photoshop 图层样式：多重描边 / 投影 / 外发光 / 混合模式） ---------------- */
  const FX_BLENDS = [
    ['source-over', '正常'], ['multiply', '正片叠底'], ['screen', '滤色'], ['overlay', '叠加'],
    ['darken', '变暗'], ['lighten', '变亮'], ['color-dodge', '颜色减淡'], ['color-burn', '颜色加深'],
    ['hard-light', '强光'], ['soft-light', '柔光'], ['difference', '差值'], ['exclusion', '排除'],
    ['hue', '色相'], ['saturation', '饱和度'], ['color', '颜色'], ['luminosity', '明度'], ['lighter', '相加'],
  ];
  const FX_PROJ = [['C', '居中'], ['E', '东'], ['W', '西'], ['N', '北'], ['S', '南'], ['NE', '东北'], ['NW', '西北'], ['SE', '东南'], ['SW', '西南']];
  function fxRgba(v, fb) {
    if (Array.isArray(v) && v.length >= 3) return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0, v[3] == null ? 255 : Number(v[3])];
    return fb.slice();
  }
  function fxHex(rgba) {
    return '#' + rgba.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(Number(x) || 0))).toString(16).padStart(2, '0')).join('');
  }
  function fxStrokesOf(a) {
    const raw = Array.isArray(a.fx_strokes) ? a.fx_strokes : [];
    return raw.map((s) => Array.isArray(s) ? [fxRgba(s[0], [255, 255, 255, 255]), Math.max(0, Number(s[1]) || 0), String(s[2] || 'C'), s[3] == null ? 100 : Math.max(0, Math.min(100, Number(s[3]) || 0))] : null).filter(Boolean);
  }
  function mixOptionsHTML(m) {
    const a = m.args || {};
    const strokes = fxStrokesOf(a);
    const shadow = Array.isArray(a.fx_shadow) ? a.fx_shadow : null;
    const glow = Array.isArray(a.fx_glow) ? a.fx_glow : null;
    // 默认展示「完整混合选项」：之前按已有效果自动聚焦子面板，用户看不到其余选项。
    const panel = S.mixPanel[m.name] || 'all';
    const show = (k) => panel === 'all' || panel === k;
    const rows = [];
    rows.push(`<div class="en-row"><label>混合选项</label><select class="en-select" data-mix-panel title="选择要编辑的混合效果">
      ${[['all', '完整混合选项'], ['stroke', '多重描边'], ['shadow', '投影'], ['glow', '外发光'], ['blend', '混合模式与不透明度']].map(([v, t]) => `<option value="${v}" ${panel === v ? 'selected' : ''}>${t}</option>`).join('')}
    </select></div>`);
    if (show('stroke')) {
      rows.push('<div class="en-mix-sec"><div class="en-mix-title">多重描边 <span class="en-mix-hint">从外圈到内圈依次绘制，最多 8 层</span></div>');
      if (!strokes.length) rows.push('<div class="form-note">还没有额外描边；点下方「添加描边」可叠加多层描边（例如外层黑边 + 内层白边）。</div>');
      strokes.forEach((st, i) => {
        rows.push(`<div class="en-mix-card en-mix-stroke" data-mix-stroke="${i}">
          <div class="en-mix-card-head"><b>描边 ${i + 1}</b><button class="mini" data-mix-stroke-del="${i}" title="删除这一层描边">删除</button></div>
          <div class="en-mix-grid">
            <label class="en-mix-field"><span>颜色</span><input type="color" class="en-mix-color" data-mix-stroke-color="${i}" value="${fxHex(st[0])}" title="描边颜色"></label>
            <label class="en-mix-field"><span>宽度 px</span><input type="number" class="en-input en-mix-num" data-mix-stroke-width="${i}" value="${st[1]}" min="0" max="128" step="0.5" title="描边宽度"></label>
            <label class="en-mix-field"><span>方向</span><select class="en-select en-mix-sel" data-mix-stroke-proj="${i}" title="投影方向">${FX_PROJ.map(([v, t]) => `<option value="${v}" ${st[2] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
            <label class="en-mix-field"><span>不透明 %</span><input type="number" class="en-input en-mix-num" data-mix-stroke-opacity="${i}" value="${st[3]}" min="0" max="100" step="1" title="不透明度 %"></label>
          </div>
        </div>`);
      });
      rows.push(`<div class="en-row en-mix-actions"><label></label><button class="mini primary" data-mix-stroke-add ${strokes.length >= 8 ? 'disabled' : ''}>＋ 添加描边</button></div></div>`);
    }
    if (show('shadow')) {
      const sh = shadow ? [fxRgba(shadow[0], [0, 0, 0, 180]), Number(shadow[1]) || 0, Number(shadow[2]) || 0, shadow[3] == null ? 6 : Number(shadow[3]), shadow[4] == null ? 100 : Number(shadow[4])] : null;
      rows.push(`<div class="en-mix-sec"><div class="en-mix-title">投影 <span class="en-mix-hint">按文字和描边的整体轮廓投影</span></div>
        <label class="en-check"><input type="checkbox" data-mix-shadow-toggle ${sh ? 'checked' : ''}> 启用投影</label>`);
      if (sh) rows.push(`<div class="en-mix-grid">
        <label class="en-mix-field"><span>颜色</span><input type="color" class="en-mix-color" data-mix-shadow-color value="${fxHex(sh[0])}" title="投影颜色"></label>
        <label class="en-mix-field"><span>不透明 %</span><input type="number" class="en-input en-mix-num" data-mix-shadow="4" value="${sh[4]}" min="0" max="100" step="1" title="不透明度 %"></label>
        <label class="en-mix-field"><span>水平偏移 px</span><input type="number" class="en-input en-mix-num" data-mix-shadow="1" value="${sh[1]}" step="1" title="水平偏移"></label>
        <label class="en-mix-field"><span>垂直偏移 px</span><input type="number" class="en-input en-mix-num" data-mix-shadow="2" value="${sh[2]}" step="1" title="垂直偏移"></label>
        <label class="en-mix-field"><span>模糊 px</span><input type="number" class="en-input en-mix-num" data-mix-shadow="3" value="${sh[3]}" min="0" max="128" step="1" title="模糊"></label>
      </div>`);
      rows.push('</div>');
    }
    if (show('glow')) {
      const gl = glow ? [fxRgba(glow[0], [255, 255, 255, 200]), glow[1] == null ? 8 : Number(glow[1]), glow[2] == null ? 100 : Number(glow[2])] : null;
      rows.push(`<div class="en-mix-sec"><div class="en-mix-title">外发光 <span class="en-mix-hint">沿文字外轮廓向四周扩散</span></div>
        <label class="en-check"><input type="checkbox" data-mix-glow-toggle ${gl ? 'checked' : ''}> 启用外发光</label>`);
      if (gl) rows.push(`<div class="en-mix-grid">
        <label class="en-mix-field"><span>颜色</span><input type="color" class="en-mix-color" data-mix-glow-color value="${fxHex(gl[0])}" title="发光颜色"></label>
        <label class="en-mix-field"><span>大小 px</span><input type="number" class="en-input en-mix-num" data-mix-glow="1" value="${gl[1]}" min="0" max="128" step="1" title="大小"></label>
        <label class="en-mix-field"><span>不透明 %</span><input type="number" class="en-input en-mix-num" data-mix-glow="2" value="${gl[2]}" min="0" max="100" step="1" title="不透明度 %"></label>
      </div>`);
      rows.push('</div>');
    }
    if (show('blend')) {
      const blend = FX_BLENDS.some(([v]) => v === a.fx_blend) ? a.fx_blend : 'source-over';
      const op = a.fx_opacity == null ? 100 : Math.max(0, Math.min(100, Number(a.fx_opacity) || 0));
      rows.push(`<div class="en-mix-sec"><div class="en-mix-title">混合模式与不透明度</div>
        <div class="en-mix-grid">
          <label class="en-mix-field en-mix-field-wide"><span>混合模式</span><select class="en-select" data-mix-blend>${FX_BLENDS.map(([v, t]) => `<option value="${v}" ${blend === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label class="en-mix-field"><span>不透明 %</span><input class="en-input en-mix-num" type="number" data-mix-opacity value="${op}" min="0" max="100" step="1"></label>
        </div></div>`);
    }
    rows.push(`<div class="en-row en-mix-actions"><label>操作</label><button class="mini" data-mix-reset title="清除这个文字素材的全部混合效果">重置混合选项</button></div>`);
    return group('混合选项', rows);
  }

  function propsHTML(t) {
    if (t && t.kind === 'char') return diffPropsHTML(t);
    if (!S.sel) {
      return group('基本信息', [
        '<div class="en-row"><label>提示</label><div class="val plain">从中间选一个材料</div></div>',
      ]);
    }
    const m = S.sel;
    const a = m.args || {};
    const ty = m.type;
    const groups = [];
    groups.push(group('基本信息', [
      row('类型', `'${ty}'`, [btn('帮助', `help:${ty}`)]),
      row('媒体名', m.name, [btn('输入', 'rename')]),
      labelColorRow(a.label_color),
    ]));

    // 官方各类型字段（ScriptParser.type_keyword_position）
    if (ty === 'Pos' || ty === 'FreePos') {
      groups.push(group('坐标', [posRow('位置', 'pos', a.pos)]));
      return groups.join('');
    }
    if (ty === 'PosGrid') {
      groups.push(group('点网格', [
        posRow('起点', 'pos', a.pos), posRow('终点', 'end', a.end),
        numRow('X 步长', a.x_step, 'x_step', 1), numRow('Y 步长', a.y_step, 'y_step', 1),
      ]));
      return groups.join('');
    }
    if (ty === 'BezierCurve') {
      groups.push(group('贝塞尔曲线', [
        posRow('起点', 'pos', a.pos),
        listRow('左控制点', 'control_left', a.control_left),
        listRow('右控制点', 'control_right', a.control_right),
        listRow('锚点', 'anchor', a.anchor),
        listRow('帧点', 'frame_point', a.frame_point),
        listRow('速度公式', 'speed_formula', a.speed_formula),
      ]));
      return groups.join('');
    }
    if (['Text', 'StrokeText', 'RichText', 'HPLabel'].includes(ty)) {
      groups.push(group('字体', [
        pathRow('字体路径', 'fontfile', a.fontfile),
        numRow('字号', a.fontsize, 'fontsize', 1),
        colorRow('颜色', 'color', a.color),
        numRow('单行字数', a.line_limit, 'line_limit', 1),
      ]));
      if (ty !== 'HPLabel') groups.push(mixOptionsHTML(m));
      if (ty === 'StrokeText' || ty === 'RichText') {
        groups.push(group('描边', [
          colorRow('描边颜色', 'edge_color', a.edge_color ?? [255,255,255,255]),
          numRow('描边宽度', a.edge_width ?? (ty==='StrokeText'?1:0), 'edge_width', 1),
          selectRow('投影方向', 'projection', a.projection || 'C', ['C', 'E', 'W', 'N', 'S', 'NE', 'NW', 'SE', 'SW']),
        ]));
      }
      if (ty === 'RichText') {
        groups.push(group('富文本图标', [
          numRow('图标缩放', a.scale, 'scale', 0.1),
          listRow('图标键', 'sub_key', a.sub_key),
          iconListRow('图标文件', 'sub_icon', a.sub_icon),
        ]));
      }
      if (ty === 'HPLabel') {
        groups.push(group('血条', [
          row('标记格式', a.marker || 'A/B', [btn('输入', 'edit:marker')]),
          pathRow('前景图', 'fg_path', a.fg_path),
          pathRow('背景图', 'bg_path', a.bg_path),
          selectRow('对齐', 'align', a.align || 'left', ['left', 'center', 'right']),
          numRow('宽度', a.width, 'width', 1),
          numRow('重复', a.repeat, 'repeat', 1),
        ]));
      }
      return groups.join('');
    }
    if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty)) {
      const boxTitle = ty === 'ChatWindow' ? '聊天窗' : ty === 'Balloon' ? '气球' : ty === 'DynamicBubble' ? '动态气泡' : '气泡';
      groups.push(group(boxTitle, [
        pathRow('底图', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
      ]));
      if (ty !== 'ChatWindow') {
        const mainRows = [
          refRow('字体', 'Main_Text', a.Main_Text, 'Text', true),
          posRow('位置', 'mt_pos', a.mt_pos),
        ];
        if (ty === 'DynamicBubble') {
          mainRows.push(posRow('终点', 'mt_end', a.mt_end));
          mainRows.push(selectRow('填充方式', 'fill_mode', a.fill_mode || 'stretch', [{ v: 'stretch', t: '拉伸' }, { v: 'collage', t: '拼贴' }]));
          mainRows.push(selectRow('适配轴', 'fit_axis', a.fit_axis || 'free', [{ v: 'free', t: '自由' }, { v: 'vertical', t: '垂直' }, { v: 'horizontal', t: '水平' }]));
        } else {
          mainRows.push(numRow('旋转', a.mt_rotate, 'mt_rotate', 1));
        }
        mainRows.push(selectRow('水平对齐', 'align', a.align || 'left', ['left', 'center', 'right']));
        mainRows.push(selectRow('垂直对齐', 'vertical_align', a.vertical_align || 'top', ['top', 'center', 'bottom']));
        mainRows.push(numRow('行距', a.line_distance, 'line_distance', 0.1));
        mainRows.push(numRow('行数', a.line_num_est, 'line_num_est', 1));
        groups.push(group('主文本', mainRows));

        const headRows = ty === 'Balloon'
          ? [
              listRow('字体', 'Header_Text', a.Header_Text),
              listRow('位置', 'ht_pos', a.ht_pos),
              listRow('旋转', 'ht_rotate', a.ht_rotate),
              listRow('目标', 'ht_target', a.ht_target),
              listRow('对齐', 'head_align', a.head_align),
            ]
          : [
              refRow('字体', 'Header_Text', a.Header_Text, 'Text', true),
              posRow('位置', 'ht_pos', a.ht_pos),
              numRow('旋转', a.ht_rotate, 'ht_rotate', 1),
              selectRow('目标', 'ht_target', a.ht_target || 'Name', [{ v: 'Name', t: 'Name' }, { v: '显示名', t: '显示名' }]),
              selectRow('对齐', 'head_align', a.head_align || 'left', ['left', 'center', 'right']),
            ];
        groups.push(group('头文本', headRows));
      } else {
        groups.push(group('子气泡', [
          listRow('子气泡键', 'sub_key', a.sub_key),
          listRow('子气泡', 'sub_Bubble', a.sub_Bubble),
          listRow('子立绘', 'sub_Anime', a.sub_Anime),
          listRow('子对齐', 'sub_align', a.sub_align),
        ]));
        groups.push(group('滚动边界', [
          posRow('滚动起点', 'sub_pos', a.sub_pos),
          posRow('滚动终点', 'sub_end', a.sub_end),
          numRow('左边界', a.am_left, 'am_left', 1),
          numRow('右边界', a.am_right, 'am_right', 1),
          numRow('子项间距', a.sub_distance, 'sub_distance', 1),
        ]));
      }
      return groups.join('');
    }
    if (ty === 'Background') {
      groups.push(group('图像', [
        pathRow('图片路径', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
      ]));
      return groups.join('');
    }
    if (ty === 'GroupedAnimation') {
      groups.push(group('组合立绘', [posRow('整体位置', 'pos', a.pos)]));
      groups.push(group('子立绘', [
        listRow('子立绘列表', 'subanimation_list', a.subanimation_list),
        listRow('子立绘坐标', 'subanimation_current_pos', a.subanimation_current_pos),
      ]));
      return groups.join('');
    }
    if (ty === 'BuiltInAnimation') {
      groups.push(group('内置动画', [
        pathRow('动画资源/预设', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
        numRow('拍率', a.tick, 'tick', 1),
        boolRow('循环播放', 'loop', a.loop !== false),
      ]));
      return groups.join('');
    }
    if (ty === 'Animation') {
      groups.push(group('立绘', [
        pathRow('图片路径', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
        numRow('拍率', a.tick, 'tick', 1),
        boolRow('循环播放', 'loop', a.loop !== false),
      ]));
      return groups.join('');
    }
    if (ty === 'Sprite') {
      groups.push(group('简易精灵立绘', [
        pathRow('图片路径', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
      ]));
      groups.push(group('眨眼与口型', [
        pathRow('眼睛图层', 'eyepath', a.eyepath),
        pathRow('嘴部图层', 'mouthpath', a.mouthpath),
        numRow('拍率', a.tick, 'tick', 1),
        numRow('眨眼均值', a.blink_mean, 'blink_mean', 0.1),
        numRow('眨眼方差', a.blink_std, 'blink_std', 0.1),
      ]));
      return groups.join('');
    }
    if (ty === 'Audio' || ty === 'BGM') {
      const rows = [
        pathRow('音频路径', 'filepath', a.filepath),
        numRow('音量', a.volume, 'volume', 5),
      ];
      if (ty === 'BGM') rows.push(boolRow('循环', 'loop', a.loop !== false));
      groups.push(group('音频', rows));
      if (ty === 'Audio') {
        const am = audioMagicFor(m.name);
        const presets = Object.keys(MW.SoundMagic?.presets || {}).filter((n) => n !== '原声');
        const magicRows = [
          `<div class="en-row"><label>用途</label><select class="en-select" data-audio-magic="mode">
            <option value="none" ${am.mode === 'none' ? 'selected' : ''}>不定义</option>
            <option value="beat" ${am.mode === 'beat' ? 'selected' : ''}>定义为节奏音</option>
            <option value="magic" ${am.mode === 'magic' ? 'selected' : ''}>作为音效魔术</option>
          </select></div>`,
        ];
        if (am.mode === 'magic') {
          magicRows.push(`<div class="en-row"><label>变声预设</label><select class="en-select" data-audio-magic="fx">
            ${presets.map((n) => `<option value="${esc(n)}" ${am.fx === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
          </select></div>`);
        }
        const opText = am.mode === 'magic' ? '把本段音频作为节奏音并套用变声预设'
          : am.mode === 'beat' ? '把本段音频作为节奏音，在对白句首触发'
            : '不定义用途；需要时再选节奏音或音效魔术';
        magicRows.push(`<div class="en-row"><label>操作</label><div class="val plain">${opText}</div>
          <button class="mini" data-act="openAudioMagic">打开音效魔术师</button></div>`);
        magicRows.push(`<div class="form-note">在音效魔术师里选好对白范围和节奏后写入剧本；会生成 &lt;全局:节奏音=本段音频 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换&gt; 这类指令。</div>`);
        groups.push(group('音效魔术师', magicRows));
      }
      return groups.join('');
    }
    // 兜底：仍显示通用图像字段
    groups.push(group('图像', [
      pathRow('图片路径', 'filepath', a.filepath),
      numRow('缩放', a.scale, 'scale', 0.01),
      posRow('位置', 'pos', a.pos),
    ]));
    return groups.join('');
  }
  function diffPropsHTML(t) {
    const name = t.name;
    const d = S.selDiff && S.selDiff.name === name ? S.selDiff.diff : (diffsOf(name)[0] || 'default');
    const r = charsRows().find((x) => x.Name === name && (x.Subtype || 'default') === d) || {};
    const p = portraitOf(name, d);
    const m = animMediaOf(name, d);
    const animOptions = [{ v: 'NA', t: '（无）' }].concat(S.media.filter((x) => x.type === 'Animation' || x.type === 'Sprite').map((x) => ({ v: x.name, t: x.name })));
    const bubbleOptions = [{ v: 'NA', t: '（无）' }];
    S.media.filter((x) => ['Bubble', 'Balloon', 'DynamicBubble'].includes(x.type))
      .forEach((x) => bubbleOptions.push({ v: x.name, t: x.name }));
    S.media.filter((x) => x.type === 'ChatWindow').forEach((x) => {
      const keys = Array.isArray(x.args.sub_key) ? x.args.sub_key : [];
      keys.forEach((key) => bubbleOptions.push({
        v: `${x.name}:${key}`,
        t: `${x.name} · ${key}`,
      }));
    });
    const currentBubble = r.Bubble || 'NA';
    if (!bubbleOptions.some((x) => x.v === currentBubble)) {
      bubbleOptions.push({ v: currentBubble, t: `${currentBubble}（当前）` });
    }
    const custom = charTableHead().filter((h) => ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'].indexOf(h) < 0);
    const rate = r.SpeechRate == null || r.SpeechRate === '' ? '0' : String(r.SpeechRate);
    const pitch = r.PitchRate == null || r.PitchRate === '' ? '0' : String(r.PitchRate);
    // 对齐回声工坊角色属性：角色 / 媒体 / 语音 / 自定义（自定义列可添加+删除-）。
    return `${group('角色', [
      row('名字', name, [btn('重命名', 'renameChar')]),
      row('差分', d, [d === 'default' ? '<button class="mini" disabled title="default 是初始立绘，不能重命名">重命名</button>' : btn('重命名', 'renameDiff'), btn('切换', 'pickDiff')]),
    ])}
    ${group('媒体', [
      selectRow('立绘', 'Animation', r.Animation || 'NA', animOptions, 'charmedia'),
      selectRow('气泡', 'Bubble', currentBubble, bubbleOptions, 'charmedia'),
    ])}
    ${group('语音', [
      row('音源', r.Voice || 'NA', [btn('选择', 'voice')]),
      row('语速', rate, [btn('选择', 'voice')]),
      row('语调', pitch, [btn('选择', 'voice')]),
    ])}
    ${group('自定义', custom.map((c) => row(c, r[c] == null ? '' : r[c], [btn('输入', `charcol:${c}`)])), `${btn('删除-', 'delCharCol')}${btn('添加+', 'addCharCol')}`)}`;
  }

  function group(title, rows, actions = '') {
    const folded = !!S.groupFold[title];
    const acts = actions ? `<span class="en-group-acts">${actions}</span>` : '';
    return `<div class="en-group${folded ? ' folded' : ''}"><div class="en-group-headbar"><button type="button" class="en-group-head" data-gfold="${esc(title)}" aria-expanded="${!folded}">${esc(title)}</button>${acts}</div>${folded ? '' : rows.filter(Boolean).join('')}</div>`;
  }
  function row(label, value, actions) {
    const acts = (actions || []).filter(Boolean).join('');
    const m = acts.match(/data-edit="([^"]+)"/);
    const attr = m
      ? `data-val-act="${m[1]}" data-copy-val="${esc(value)}" title="${esc(value)}（点击修改 · Alt+点击复制）"`
      : `data-copy-val="${esc(value)}" title="${esc(value)}（点击复制）"`;
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" ${attr}>${esc(value)}</div>${acts}</div>`;
  }
  const INLINE_VALUE_ACT = (a) => /^(?:num:|charcol:|path:)/.test(a) || a === 'rename' || a === 'edit:marker';
  async function applyInlineValue(action, raw) {
    const m = S.sel, tc = activeTab();
    const text = String(raw == null ? '' : raw).trim();
    if (action.startsWith('num:')) {
      const key = action.slice(4);
      const num = Number(text);
      if (!text || Number.isNaN(num)) { MW.toast('请输入数字', 'warn'); return; }
      if (tc && tc.kind === 'char' && ['SpeechRate', 'PitchRate'].includes(key)) {
        const d = S.selDiff ? S.selDiff.diff : 'default';
        const v = Math.max(-500, Math.min(500, num));
        setCharCell(tc.name, d, key, String(v));
        render();
        return;
      }
      if (!m) return;
      patchMedia(m.name, { [key]: num }, '设置' + key);
      render();
      return;
    }
    if (action.startsWith('path:')) {
      if (!m) return;
      const key = action.slice(5);
      const v = normalizePropertyPath(text);
      if (!v) { MW.toast('路径不能为空', 'warn'); return; }
      if (v === String(m.args[key] || '')) return;
      patchMedia(m.name, { [key]: v }, '设置' + key);
      render();
      return;
    }
    if (action.startsWith('charcol:')) {
      if (!tc || tc.kind !== 'char') return;
      const key = action.slice(8);
      const d = S.selDiff ? S.selDiff.diff : 'default';
      if (text === (charField(tc.name, d, key) || '')) return;
      setCharCell(tc.name, d, key, text);
      render();
      return;
    }
    if (action === 'rename') {
      if (!m || !text || text === m.name) return;
      void renameMedia(m.name, text);
      return;
    }
    if (action === 'edit:marker') {
      if (!m || !text) return;
      patchMedia(m.name, { marker: text }, '设置标记格式');
      render();
      return;
    }
  }
  function startInlineValueEdit(vEl, action) {
    if (!vEl || vEl.querySelector('.val-inline-input')) return;
    const old = vEl.innerHTML;
    const raw = vEl.dataset.copyVal != null ? vEl.dataset.copyVal : vEl.textContent;
    const cur = String(raw === '（未设置）' ? '' : raw);
    const inp = document.createElement('input');
    inp.className = 'val-inline-input';
    if (action.startsWith('num:')) { inp.type = 'number'; inp.inputMode = 'decimal'; }
    inp.value = cur;
    vEl.textContent = '';
    vEl.appendChild(inp);
    inp.focus(); inp.select();
    let done = false;
    const restore = () => { if (done) return; done = true; vEl.innerHTML = old; };
    const commit = async () => {
      if (done) return; done = true;
      const text = inp.value;
      try { await applyInlineValue(action, text); }
      finally { if (vEl.isConnected) vEl.innerHTML = old; }
    };
    inp.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); restore(); }
    });
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('blur', () => { if (!done) void commit(); });
  }
  function btn(text, act) {
    return `<button class="mini" data-edit="${esc(act)}">${esc(text)}</button>`;
  }
  function numRow(label, value, key, step) {
    const v = value == null ? '' : value;
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val num" data-val-act="num:${esc(key)}" data-copy-val="${esc(v)}" title="${esc(v)}（点击修改 · Alt+点击复制）">${esc(v === '' ? '（未设置）' : v)}</div>
      <span class="en-step">
        <button data-step="${esc(key)}" data-dir="1" data-by="${step}">▲</button>
        <button data-step="${esc(key)}" data-dir="-1" data-by="${step}">▼</button>
      </span>
      <button class="mini" data-edit="num:${esc(key)}">数值</button></div>`;
  }
  function fmtPos(p) { return Array.isArray(p) ? `(${p[0]},${p[1]})` : '（未设置）'; }
  function fmtColor(c) { return Array.isArray(c) ? `(${c.join(',')})` : (c || '（未设置）'); }

  /* ---------------- 底部：变体条 ---------------- */
  function footerHTML(t) {
    if (t.type === 'Video') {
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
        title="${v.t==='Spine'?'导入骨骼、图集和贴图，选择动作差分':'左键选择本机文件导入；右键从文件批量新增'}">${icon(v.t==='Spine'?'layers':(TYPE_META[v.t] || {}).icon || 'plus')}${esc(v.n)}</button>`).join('') : '<span class="en-newlabel">新增</span>'}
      <span class="sp"></span>
      ${t.type==='Animation'&&MW.Spine.is(S.sel?.args.filepath)?'<button class="btn small" data-sp-edit>切换差分</button>':''}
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
    root.querySelectorAll('[data-diffcard]').forEach((b) => {
      const i = Number(b.dataset.diffcard);
      b.onclick = e => pickDiff(activeTab().name,i,e);
      b.ondblclick = () => doApplyDiff();
      b.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation();
        const t = activeTab();
        if (!t || t.kind !== 'char') return;
        openDiffMenu(e, t.name, diffsOf(t.name)[i] || 'default');
      };
    });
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
    root.querySelectorAll('[data-newmedia]').forEach((b) => {
      if(b.dataset.newmedia==='Spine'){
        b.onclick=()=>openSpine();b.oncontextmenu=e=>{e.preventDefault();openSpine();};return;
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
    const cur = Number(m.args[key] == null ? 0 : m.args[key]);
    const next = Math.round((cur + delta) * 1000) / 1000;
    patchMedia(m.name, { [key]: next }, '调整' + key);
    render();
  }

  /** 官方项目设置（GUI_NewProject 项目设置复用向导）：名称/封面/分辨率/帧率/图层 */
  function openProjectSettings() {
    const doc = MW.S.doc;
    if (!doc) return;
    const meta = doc.meta || (doc.meta = {});
    const cfg = doc.config || (doc.config = { width: 1920, height: 1080, frameRate: 30, zorder: [] });
    const host = document.createElement('div');
    host.className = 'en-dlg';
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    const fld = (id, label, val) => `<label class="en-dlg-field">${label}
      <input class="input en-dlg-control" id="${id}" value="${esc(val == null ? '' : val)}"></label>`;
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="项目设置" style="width:min(640px,94vw)">
        <div class="attr-head"><b>项目设置</b><span>${esc(meta.name || '未命名工程')}</span><button data-close="1">×</button></div>
        <div class="en-dlg-form en-dlg-form2 en-dlg-pad">
          ${fld('psName', '工程名', meta.name)}
          ${fld('psAuthor', '作者', meta.author)}
          ${fld('psCover', '封面路径', meta.cover)}
          ${fld('psLicence', '许可', meta.licence)}
          ${fld('psWidth', '画布宽', cfg.width)}
          ${fld('psHeight', '画布高', cfg.height)}
          ${fld('psFps', '帧率', cfg.frameRate)}
          ${fld('psZorder', '图层顺序（逗号分隔）', (cfg.zorder || []).join(','))}
          <label class="en-dlg-field en-dlg-field-full">描述
            <textarea class="textarea en-dlg-textarea" id="psDescribe">${esc(meta.describe || '')}</textarea></label>
        </div>
        <div class="attr-foot"><span class="tiny">画布宽高须为正偶数</span><span class="sp"></span>
          <button data-close="1">取消</button><button class="primary" id="psOk">确定</button></div>
      </div>`;
    document.body.appendChild(host);
    const close = () => host.remove();
    host.querySelectorAll('[data-close]').forEach((b) => b.onclick = close);
    host.querySelector('#psOk').onclick = () => {
      const g = (id) => host.querySelector('#' + id).value.trim();
      const w = Math.round(Number(g('psWidth'))), h = Math.round(Number(g('psHeight'))), fps = Math.round(Number(g('psFps')));
      if (!(w > 0 && w % 2 === 0 && h > 0 && h % 2 === 0)) return MW.toast('画布宽高必须是正偶数', 'warn');
      if (!(fps >= 1 && fps <= 120)) return MW.toast('帧率范围 1-120', 'warn');
      if (MW.mark) MW.mark('项目设置');
      meta.name = g('psName') || meta.name;
      meta.author = g('psAuthor');
      meta.cover = g('psCover');
      meta.licence = g('psLicence');
      meta.describe = host.querySelector('#psDescribe').value;
      cfg.width = w; cfg.height = h; cfg.frameRate = fps;
      cfg.zorder = g('psZorder').split(',').map((s) => s.trim()).filter(Boolean);
      MW.S.ui.dirty = true;
      close();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      render();
      MW.toast('项目设置已更新（记得保存）', 'ok', 1800);
    };
  }
  function downloadText(name, text) {
    const blob = new Blob([String(text == null ? '' : text)], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const EXPORT_ITEMS = [
    { id: 'media', label: '媒体库定义', hint: '.媒体库.txt' },
    { id: 'chars', label: '角色配置表', hint: '.角色配置.tsv' },
    { id: 'rgl-echo', label: '回声剧本', hint: '.回声.rgl' },
    { id: 'csv', label: '台词表', hint: '.csv' },
  ];
  /** 官方“导出脚本三件套”：媒体库.txt / 角色配置.tsv / 每个剧本.rgl
   *  走 Rust 内核的「解析→按原版规则导出」，保证导出内容=编译所见（不再直接吐原文）。
   *  可选内容由用户在菜单中勾选。
   */
  async function runExport(formats) {
    const doc = MW.S.doc;
    if (!doc) return MW.toast('没有打开工程', 'warn');
    if (!formats.length) return MW.toast('请至少勾选一项要导出的内容', 'warn');
    try {
      const results = await Promise.all(formats.map((fmt) => MW.api.exportDoc(doc, fmt, false)));
      results.forEach((r, i) => downloadText(r.filename || `${projName()}.${formats[i]}`, r.content));
      MW.toast(`已导出 ${results.length} 个文件：${results.map((r) => r.filename).join('、')}`, 'ok', 2600);
    } catch (e) {
      MW.toast('导出失败：' + (e && e.message ? e.message : e), 'err', 4200);
    }
  }
  function openExportMenu(anchor) {
    document.querySelectorAll('.en-xmenu').forEach((x) => x.remove());
    const host = document.createElement('div');
    host.className = 'en-xmenu ctx-menu';
    host.setAttribute('role', 'menu');
    host.setAttribute('aria-label', '选择导出内容');
    const picks = new Set(['media', 'chars', 'rgl-echo']);
    host.innerHTML = `<div class="en-xmenu-head">选择要导出的内容</div>${EXPORT_ITEMS.map((it) => `<button type="button" class="ctx-item en-xitem ${picks.has(it.id) ? 'on' : ''}" role="menuitemcheckbox" aria-checked="${picks.has(it.id)}" data-efmt="${it.id}"><span class="en-xcheck" aria-hidden="true"></span><span class="en-xtitle">${esc(it.label)}</span><span class="en-xhint">${esc(it.hint)}</span></button>`).join('')}
      <div class="ctx-sep"></div>
      <div class="en-xmenu-foot"><button type="button" class="btn small ghost" data-eall>全选</button><button type="button" class="btn small primary" data-ego>导出所选 (${picks.size})</button></div>`;
    document.body.appendChild(host);
    const go = host.querySelector('[data-ego]');
    const sync = () => {
      host.querySelectorAll('[data-efmt]').forEach((b) => {
        const on = picks.has(b.dataset.efmt);
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      });
      go.textContent = `导出所选 (${picks.size})`;
      const all = host.querySelector('[data-eall]');
      if (all) all.textContent = picks.size === EXPORT_ITEMS.length ? '全不选' : '全选';
    };
    const place = () => {
      const a = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 80, bottom: 80, top: 80 };
      const r = host.getBoundingClientRect();
      host.style.left = Math.max(8, Math.min(a.left, window.innerWidth - r.width - 8)) + 'px';
      host.style.top = Math.max(8, Math.min(a.bottom + 4, window.innerHeight - r.height - 8)) + 'px';
    };
    place();
    sync();
    host.querySelectorAll('[data-efmt]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); const id = b.dataset.efmt; if (picks.has(id)) picks.delete(id); else picks.add(id); sync(); };
    });
    host.querySelector('[data-eall]').onclick = (e) => {
      e.stopPropagation();
      if (picks.size === EXPORT_ITEMS.length) picks.clear(); else EXPORT_ITEMS.forEach((it) => picks.add(it.id));
      sync();
    };
    const close = () => {
      host.remove();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
    };
    const outside = (ev) => { if (ev.target && host.contains(ev.target)) return; close(); };
    const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); close(); } };
    go.onclick = async (e) => {
      e.stopPropagation();
      const picked = EXPORT_ITEMS.filter((it) => picks.has(it.id)).map((it) => it.id);
      close();
      await runExport(picked);
    };
    setTimeout(() => {
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', close);
      go.focus();
    }, 0);
  }
  function exportScripts() { openExportMenu(root.querySelector('[data-act="exportScripts"]')); }

  function filePickerSpec(ty, key) {
    if (key === 'fontfile') return { kind: 'font', title: '选择字体文件', filter: '字体文件 (*.ttf;*.otf;*.ttc)|*.ttf;*.otf;*.ttc|所有文件 (*.*)|*.*' };
    if (ty === 'Audio' || ty === 'BGM') return { kind: 'audio', title: ty === 'BGM' ? '选择背景音乐' : '选择音效音频', filter: '音频文件 (*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b)|*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b|所有文件 (*.*)|*.*' };
    if (key === 'eyepath' || key === 'mouthpath' || key === 'fg_path' || key === 'bg_path' || ['Background', 'Animation', 'Sprite', 'Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty)) {
      const title = key === 'eyepath' || key === 'mouthpath' ? '选择立绘差分图层' : '选择图片';
      return { kind: 'image', title, filter: '图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp|所有文件 (*.*)|*.*' };
    }
    if (ty === 'BuiltInAnimation' || ty === 'GroupedAnimation') return { kind: 'any', title: '选择媒体文件', filter: '媒体文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm|所有文件 (*.*)|*.*' };
    return { kind: 'any', title: '选择文件', filter: '所有文件 (*.*)|*.*' };
  }
  /** 点击“选择”直接弹系统资源管理器（选择按钮 → 选文件，最多两次点击）；取消保持原路径。 */
  async function pickNativePath(spec, initialDir = '') {
    const paths = await MW.native.pickFiles(spec.kind, false, { title: spec.title, filter: spec.filter, initialDir });
    return paths && paths[0] ? paths[0] : null;
  }
  async function pickPathFor(key) {
    const m = S.sel;
    if (!m) return;
    const spec = filePickerSpec(m.type, key);
    let picked;
    try { picked = await pickNativePath(spec, m.args?.[key] || ''); }
    catch (e) { MW.toast('未能打开文件选择框：' + e.message, 'warn'); return; }
    if (!picked) return; // 取消：保留原路径
    let v = normalizePropertyPath(picked);
    if (!v) return;
    if ((m.type === 'Audio' || m.type === 'BGM') && key === 'filepath' && /\.(mp3|m4a|flac|aac|opus|wma|aiff|aif|m4b)$/i.test(v)) {
      // 直接选择时不再额外弹窗追问转换，避免超过两次点击；只有明确设为“自动转换”才转。
      const mode = MW.Preferences?.current?.autoConvert || 'ask';
      if (mode === 'yes') {
        try {
          const cr = await MW.api.audioConvert(v, 'wav');
          if (cr?.relativePath || cr?.path) { v = cr.relativePath || cr.path; MW.toast('已自动转换为 WAV：' + v, 'ok'); }
        } catch (ce) { MW.toast('音频转换失败，仍保留原路径：' + ce.message, 'warn'); }
      }
    }
    patchMedia(m.name, { [key]: v }, '设置' + key);
    render();
  }

  /** 文件路径选择：列出工程里已有的同类路径，也允许直接输入/粘贴绝对路径 */
  function openPathPicker(key) {
    const m = S.sel;
    if (!m) return;
    const known = [];
    S.media.forEach((x) => {
      ['filepath', 'fontfile', 'fg_path', 'bg_path', 'eyepath', 'mouthpath'].forEach((k) => {
        const v = x.args && x.args[k];
        if (v && String(v) !== 'black' && String(v) !== 'white' && known.indexOf(v) < 0) known.push(v);
      });
    });
    const host = document.createElement('div');
    host.className = 'en-dlg';
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="选择文件路径" style="width:min(620px,92vw)">
        <div class="attr-head"><b>选择文件路径</b><span>${esc(m.type)} · ${esc(key)}</span><button data-close="1">×</button></div>
        <div class="en-dlg-pad">
          <div style="display:flex;gap:8px;align-items:center">
            <input class="input en-dlg-control en-dlg-mono-field en-path-input" id="enPathInput" value="${esc(m.args[key] || '')}" placeholder="输入或粘贴完整路径（支持通配符 * 或 [0-9]）" style="flex:1">
            <button type="button" class="btn small" id="enPathBrowse">从本机浏览…</button>
          </div>
          <div class="en-dlg-list">
            ${known.length ? known.map((p) => `<button class="en-path-item en-dlg-path-item" data-path="${esc(p)}">${esc(p)}</button>`).join('')
              : '<div class="en-dlg-empty">工程里还没有可参考的路径，请直接输入或浏览本机文件</div>'}
          </div>
        </div>
        <div class="attr-foot"><span></span><span class="sp"></span>
          <button data-close="1">取消</button><button class="primary" id="enPathOk">确定</button></div>
      </div>`;
    document.body.appendChild(host);
    const close = () => host.remove();
    host.querySelectorAll('[data-close]').forEach((b) => b.onclick = close);
    host.querySelectorAll('[data-path]').forEach((b) => b.onclick = () => { host.querySelector('#enPathInput').value = b.dataset.path; });
    host.querySelector('#enPathBrowse').onclick = async () => {
      const filter = key === 'fontfile'
        ? '字体文件 (*.ttf;*.otf;*.ttc)|*.ttf;*.otf;*.ttc|所有文件 (*.*)|*.*'
        : (m.type === 'Audio' || m.type === 'BGM')
          ? '音频文件 (*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b)|*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b|所有文件 (*.*)|*.*'
          : '媒体文件 (*.png;*.jpg;*.webp;*.gif;*.mp4;*.webm)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm|所有文件 (*.*)|*.*';
      try {
        const kind = key === 'fontfile' ? 'font' : (m.type === 'Audio' || m.type === 'BGM' ? 'audio' : 'image');
        const paths = await MW.native.pickFiles(kind, false, { title: `选择 ${m.type} · ${key}`, filter });
        if (paths && paths[0]) host.querySelector('#enPathInput').value = MW.cleanPath ? MW.cleanPath(paths[0]) : paths[0];
      } catch (e) { MW.toast('未能调用系统选择器：' + (e && e.message ? e.message : e), 'warn'); }
    };
    host.querySelector('#enPathOk').onclick = async () => {
      let v = MW.cleanPath ? MW.cleanPath(host.querySelector('#enPathInput').value) : host.querySelector('#enPathInput').value.trim();
      close();
      if (!v || v === (m.args[key] || '')) return;
      if ((m.type === 'Audio' || m.type === 'BGM') && key === 'filepath' && /\.(mp3|m4a|flac|aac|opus|wma|aiff|aif|m4b)$/i.test(v)) {
        const mode = MW.Preferences?.current?.autoConvert || 'ask';
        const doConv = mode === 'yes' || (mode === 'ask' && await MW.native.confirm('回声工坊推荐将有损音频转为 WAV/OGG 以确保波形分析与帧同步。\n是否立即用 FFmpeg 自动转换为 WAV？', '音频转换'));
        if (doConv) {
          try {
            const cr = await MW.api.audioConvert(v, 'wav');
            if (cr?.relativePath || cr?.path) { v = cr.relativePath || cr.path; MW.toast('已自动转换为 WAV：' + v, 'ok'); }
          } catch (ce) { MW.toast('音频转换失败，仍保留原路径：' + ce.message, 'warn'); }
        }
      }
      patchMedia(m.name, { [key]: v }, '设置' + key);
      render();
    };
    const inp = host.querySelector('#enPathInput');
    inp.focus();
    inp.addEventListener('keydown', (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Enter') host.querySelector('#enPathOk').click();
      if (ev.key === 'Escape') close();
    });
  }

  /* 素材找回：用当前内存稿做快照。查询和预览不改变工程，确认后整批只压一个撤销点。 */
  let relocateBusy = false;
  const relFields={portrait:'独立立绘',music_override:'单句音乐',video:'视频',texture:'粒子贴图',bgm:'背景音乐',layer:'演出素材',variant:'图层差分',layer_tex:'演出贴图',eye_path:'眼睛',mouth_path:'口型',font_file:'字体',filepath:'素材',fontfile:'字体',fg_path:'前景',bg_path:'底图',sub_icon:'行内图标',eyepath:'眼睛',mouthpath:'口型',image:'图片',sound:'剧本声音'};
  const relPath=s=>(MW.cleanPath?MW.cleanPath(s):s.trim().replace(/^"(.*)"$/,'$1')).replace(/\\/g,'/');
  async function checkMediaMissing(){return (await MW.api.relink(MW.S.doc,{})).missing;}
  async function openRelocateDialog(preset,auto=false) {
    if(relocateBusy||!MW.S.doc||document.getElementById('mwRelink'))return;
    const doc=MW.S.doc,source=MW.S.source?.path||'',snapshot=JSON.stringify(doc),original=structuredClone(MW.EditWorkspace.pack(doc));
    const changed=()=>MW.S.doc!==doc||JSON.stringify(doc)!==snapshot||(MW.S.source?.path||'')!==source;
    let plan;
    try{relocateBusy=true;plan=await MW.api.relink(original,{});}
    catch(e){return MW.toast('检测素材失败：'+e.message,'err');}
    finally{relocateBusy=false;}
    if(changed()||MW.S.mode!=='normal')return;
    if(!plan.missing.length){
      if(!auto)MW.toast(`已检查 ${plan.checked} 处文件引用，没有发现缺失`+(plan.unsupported?`；另有 ${plan.unsupported} 处别名或不支持的路径未检查`:''),'ok',3500);
      return;
    }
    const focus=document.activeElement,host=document.createElement('dialog');host.id='mwRelink';host.setAttribute('aria-labelledby','relTitle');
    host.innerHTML=`<header><b id="relTitle">找回素材</b><span id="relStat"></span><button data-close title="关闭（Esc）" aria-label="关闭">${icon('close')}</button></header>
      <div class="rel-search"><label for="relDirs">搜索范围<small>每行一个目录</small></label><textarea spellcheck="false" id="relDirs" rows="2" placeholder="粘贴文件夹路径，可一次搜索多个目录"></textarea><div><button id="relPickDir">选择文件夹…</button><button id="relRoot">当前工程</button><button id="relSearch">${icon('search')}搜索目录</button></div></div>
      <div class="rel-tools"><select id="relFilter" aria-label="筛选状态"></select><input id="relQuery" type="search" aria-label="查找素材" placeholder="搜索素材、角色或路径"><button id="relUnique">选用唯一匹配</button><button id="relAll">全部脱机</button></div>
      <div id="relInfo" role="status"></div><div id="relRows" tabindex="-1"></div>
      <div class="rel-pages"><button id="relPrev">上一页</button><span></span><button id="relNext">下一页</button></div>
      <footer><span id="relHint"></span><button id="relBack">取消</button><button class="rel-primary" id="relOk">预览修改</button></footer>`;
    document.body.append(host);
    const $=s=>host.querySelector(s),btn=$('#relOk'),area=$('#relRows'),dirs=$('#relDirs'),filter=$('#relFilter'),query=$('#relQuery');
    const selections=new Map(),offline=new Set();let review=null,busy=false,page=0,limit=50,scope='';
    const selected=id=>selections.get(id)||'';
    const close=()=>{host.close();host.remove();if(focus?.isConnected)focus.focus({preventScroll:true});};
    const info=(s,error=false)=>{$('#relInfo').textContent=s;$('#relInfo').classList.toggle('error',error);};
    const warning='工程或素材已经变化。请关闭窗口，重新检测。';
    const showStats=()=>{
      const n=selections.size,total=plan.missing.length;
      $('#relStat').textContent=`[${n+offline.size}/${total}]`;
      $('#relHint').textContent=review?`本次修改 ${n} 处，其他 ${total-n} 处保留原路径。可整批撤销。`:`已选 ${n} 处 · 暂不处理 ${offline.size} 处 · 留空保留原路径`;
      btn.disabled=busy||!n;btn.textContent=review?`确认替换 ${n} 处`:'预览修改';
      $('#relBack').textContent=review?'返回选择':'取消';
    };
    const choose=(id,path,skip=false)=>{
      if(skip)offline.add(id);else offline.delete(id);
      if(path)selections.set(id,path);else selections.delete(id);
      showStats();
    };
    const getRows=()=>{
      const q=query.value.trim().toLowerCase();return plan.missing.filter(x=>{
        if(review)return selections.has(x.id);
        if(q&&!`${x.name} ${x.path} ${selected(x.id)}`.toLowerCase().includes(q))return false;
        if(filter.value==='pending')return !selections.has(x.id)&&!offline.has(x.id);
        if(filter.value==='picked')return selections.has(x.id);
        return !filter.value||filter.value===x.status;
      });
    };
    function renderList(){
      const f=filter.value,all=plan.missing.length;
      filter.innerHTML=[['','全部缺失',all],['choose','需确认',plan.conflicts],['unique','唯一匹配',plan.unique],['missing','未匹配',all-plan.unique-plan.conflicts],['pending','待处理',all-offline.size-selections.size],['picked','已选择',selections.size]].map(([k,s,n])=>`<option value="${k}">${s} · ${n}</option>`).join('');filter.value=f;
      const rows=getRows(),last=Math.max(0,Math.ceil(rows.length/limit)-1);page=Math.min(page,last);
      $('.rel-pages').hidden=last===0;$('.rel-pages span').textContent=`${page+1} / ${last+1} 页`;$('#relPrev').disabled=!page;$('#relNext').disabled=page>=last;
      $('.rel-search').hidden=$('.rel-tools').hidden=!!review;
      $('#relTitle').textContent=review?'确认新旧路径':'找回素材';
      $('#relUnique').disabled=!rows.some(r=>r.status==='unique'&&!offline.has(r.id)&&!selections.has(r.id));
      const visible=rows.slice(page*limit,(page+1)*limit);
      area.innerHTML=visible.map(x=>{
        const files=plan.candidates[x.group]||[],chosen=selected(x.id),skip=offline.has(x.id);
        const title=skip?'暂不处理':chosen?'已选':x.status==='choose'?`需确认 · ${files.length} 个候选`:x.status==='unique'?'唯一匹配':'未匹配';
        const detail=review?`<div class="rel-pair"><span>${esc(x.path)}</span><strong>${esc(review.get(x.id))}</strong></div>`:
          `<div class="rel-dest">${files.length?`<select aria-label="${esc(x.name)} 的候选位置"><option value="">${x.status==='choose'?'有重名或未完整扫描，请确认路径':'选择找到的文件'}</option>${files.map(p=>`<option ${chosen===p?'selected':''} value="${esc(p)}">${esc(p)}</option>`).join('')}</select>`:''}<input class="rel-next" spellcheck="false" aria-label="${esc(x.name)} 的新路径" placeholder="${skip?'保留脱机，填写后恢复':'或直接粘贴新文件的完整路径'}" value="${esc(chosen)}"></div><button class="rel-skip" aria-pressed="${skip}">${skip?'恢复':'脱机'}</button>`;
        return `<div class="rel-row" data-id="${esc(x.id)}" data-status="${chosen?'picked':skip?'skip':x.status}"><div class="rel-origin"><div><b>${esc(x.name)}</b><small>${relFields[x.field]}${x.line?` · 第 ${x.line} 行`:''}</small></div><span title="${esc(x.path)}">${esc(review?x.file:x.path)}</span><em>${esc(title)}</em></div>${detail}</div>`;
      }).join('')||'<div class="rel-empty">没有符合条件的素材，试试其他关键词或筛选。</div>';
      showStats();
    }
    function stateText(){
      const incomplete=!plan.complete?` · ${plan.skipped} 项跳过${plan.truncated?'，达到扫描上限':''}，请缩小范围复查`:'';
      const note=plan.unsupported?` · 未检查 ${plan.unsupported} 处别名或不支持的路径`:'';
      info((scope?`已扫描 ${plan.scanned} 项 · 唯一匹配 ${plan.unique} · 需确认 ${plan.conflicts}`:`已检查 ${plan.checked} 处引用 · 缺失 ${plan.missing.length} 处。可粘贴目录查找，或逐项填写。`)+incomplete+note,!!incomplete);
    }
    function searchScope(){return [...new Set(dirs.value.split(/\r?\n/).map(relPath).filter(Boolean))];}
    function setBusy(v){busy=v;for(const panel of host.querySelectorAll('.rel-search,.rel-tools,#relRows,.rel-pages'))panel.inert=v;showStats();}
    async function execute(action){
      if(busy||!host.isConnected)return;
      if(changed())return info(warning,true);
      const scan=action==='search',apply=action==='apply',options={ifRevision:plan.revision};
      if(scan){options.directories=searchScope();if(!options.directories.length){dirs.focus();return info('先粘贴一个或多个文件夹路径。',true);}}
      else {options.choices=[...selections].map(([id,path])=>({id,path}));options.apply=apply;}
      setBusy(true);info(scan?'正在检查子目录和同名文件…':'正在复核位置与文件类型…');
      try{
        const res=await MW.api.relink(original,options);
        if(!host.isConnected)return;
        if(changed()||res.root!==plan.root)return info(warning,true);
        if(scan){
          scope=dirs.value;plan=res;const live=new Set(res.missing.map(x=>x.id));
          for(const key of [...selections.keys(),...offline])if(!live.has(key)){offline.delete(key);selections.delete(key);}
          page=0;filter.value='';renderList();stateText();
        }else if(!apply){
          review=new Map(res.changes.map(x=>[x.id,x.after]));page=0;renderList();area.scrollTop=0;info('请核对每项新路径。确认只更新当前工作稿，不会移动文件或覆盖原工程。');btn.focus();
        }else{
          if(!res.applied||!res.updated||res.changes.some(x=>review.get(x.id)!==x.after))return info('新路径发生变化，请返回选择并重新预览。',true);
          MW.mark('批量找回素材');MW.EditWorkspace.restore(res.updated);MW.EditWorkspace.bindCopy(doc,res.updated);Object.assign(doc,res.updated);syncMedia();close();MW.emit('doc');MW.compileNow();render();
          MW.toast(`已更新 ${res.changes.length} 处引用，可以整批撤销`,'ok',3000);
        }
      }catch(e){if(host.isConnected)info(e.name==='AbortError'?'扫描超时，请缩小搜索目录。':e.message,true);}
      finally{if(host.isConnected)setBusy(false);}
    }
    host.oncancel=e=>{e.preventDefault();close();};host.onkeydown=e=>{e.stopPropagation();if(e.target===dirs&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();execute('search');}};
    $('[data-close]').onclick=close;
    $('#relRoot').disabled=!plan.root;$('#relRoot').title=plan.root||'先打开工程';
    $('#relPickDir')?.addEventListener('click',async()=>{
      try{
        const r=await MW.api.dialogPick({kind:'dir',title:'选择搜索素材的文件夹',initialDir:plan.root||''});
        if(!r.cancelled&&r.path){const roots=searchScope();const p=relPath(r.path);if(!roots.includes(p))roots.push(p);dirs.value=roots.join('\n');dirs.dispatchEvent(new Event('input'));}
      }catch(e){MW.toast('未能调用系统选择器：'+e.message,'warn');}
    });
    $('#relRoot').onclick=()=>{const roots=searchScope();if(!roots.includes(plan.root))roots.push(plan.root);dirs.value=roots.join('\n');dirs.dispatchEvent(new Event('input'));};
    dirs.oninput=()=>{
      if(scope&&scope!==dirs.value){
        for(const row of plan.missing){if((plan.candidates[row.group]||[]).includes(selected(row.id)))selections.delete(row.id);row.status='missing';}
        plan.candidates={};plan.unique=plan.conflicts=0;scope='';renderList();info('目录已变更，请重新搜索。');
      }
    };
    $('#relSearch').onclick=()=>execute('search');
    filter.onchange=query.oninput=()=>{page=0;renderList();area.scrollTop=0;};
    $('#relPrev').onclick=()=>{page--;renderList();area.scrollTop=0;};$('#relNext').onclick=()=>{page++;renderList();area.scrollTop=0;};
    $('#relUnique').onclick=()=>{
      for(const x of getRows())if(x.status==='unique'&&!selected(x.id)&&!offline.has(x.id))selections.set(x.id,plan.candidates[x.group][0]);
      renderList();info('只选入筛选内的唯一匹配，重名项请逐条确认。');
    };
    $('#relAll').onclick=()=>{selections.clear();for(const x of plan.missing)offline.add(x.id);filter.value='';renderList();info('全部保留原路径。可关闭窗口，或点恢复继续选择。');};
    area.onclick=e=>{if(!e.target.matches('.rel-skip'))return;const id=e.target.closest('[data-id]').dataset.id;choose(id,'',!offline.has(id));renderList();};
    area.oninput=e=>{
      const el=e.target,row=el.closest('[data-id]');if(!row)return;
      const path=relPath(el.value);choose(row.dataset.id,path);const select=row.querySelector('select');
      if(el===select)row.querySelector('input').value=path;else if(select)select.value=path;
      row.dataset.status=path?'picked':'missing';row.querySelector('em').textContent=path?'已选':'待处理';
      const skip=row.querySelector('.rel-skip');skip.textContent='脱机';skip.setAttribute('aria-pressed','false');
      $('#relUnique').disabled=!getRows().some(r=>r.status==='unique'&&!offline.has(r.id)&&!selections.has(r.id));
      const opts=filter.options;opts[4].textContent=`待处理 · ${plan.missing.length-offline.size-selections.size}`;opts[5].textContent=`已选择 · ${selections.size}`;
    };
    $('#relBack').onclick=()=>{if(!review)return close();if(!busy){review=null;page=0;renderList();stateText();}};
    btn.onclick=()=>execute(review?'apply':'preview');
    renderList();stateText();host.showModal();dirs.focus();
  }

  /** 打开真正工程时自动检测一次（同一工程不重复弹） */
  function maybeRelocate() {
    const src = MW.S.source?.path || MW.S.mediaSource;
    if (!src) return;
    // 无头验收/调试参数下不自动弹窗，避免打断脚本；工具栏按钮仍可手动打开
    const q = new URLSearchParams(location.search);
    if (q.get('shot') || q.get('media') || q.get('char') || q.get('rglmenu') || q.get('noReloc')) return;
    const key=src+'\n'+(MW.S.source?.episode||'');
    if (S.relocSrc === key || MW.S.mode!=='normal'||MW.Atelier?.practicing) return;
    S.relocSrc = key;
    openRelocateDialog(null,true);
  }

  /** 官方语音选择器（对齐回声工坊 GUI_VoiceChooser）：Voice = Engine::speaker[:style:degree:roleplay] */
  function openVoiceChooser(name, subtype) {
    const cur = charField(name, subtype, 'Voice') || 'NA';
    const parts = cur === 'NA' ? ['Aliyun', ''] : (cur.indexOf('::') >= 0 ? cur.split('::') : ['Aliyun', cur]);
    const engine = ['Aliyun', 'Azure', 'Tencent', 'Beats', 'System'].includes(parts[0]) ? parts[0] : 'Aliyun';
    const rest = (parts[1] || '').split(':');
    let speaker = engine === 'System' ? cur.slice('System::'.length) : rest[0] || '';
    const style = rest[1] || 'general';
    const degree = rest[2] || '1.0';
    const roleplay = rest[3] || 'Default';
    const rate = parseInt(charField(name, subtype, 'SpeechRate'), 10) || 0;
    const pitch = parseInt(charField(name, subtype, 'PitchRate'), 10) || 0;
    const LIB = window.MW?.voiceLib || {};
    const SERVICES = [
      ['Aliyun', '阿里云'], ['Azure', '微软Azure'], ['Tencent', '腾讯云'],
      ['Beats', '节奏音'], ['System', '系统'],
    ];
    const voicesOf = (svc) => {
      const list = (LIB[svc] || []).slice();
      // 与 Echo 一致：中文优先，其次 multi，再其它；同组内保持原始顺序
      list.sort((a, b) => {
        const rank = (l) => l === 'zh' ? 1 : l === 'multi' ? 2 : 3;
        return rank(a.lang) - rank(b.lang);
      });
      return list;
    };
    const host = document.createElement('div');
    host.className = 'en-dlg en-vc-host';
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    // 系统声音（本机 speechSynthesis）
    const synth = window.speechSynthesis;
    const sysVoices = () => (synth?.getVoices?.() || []).map(v => ({ service:'System', voice:v.name, desc:v.name, lang:v.lang, styles:'', roles:'' }));
    const optsHTML = (list, chosen) => list.length
      ? list.map(v => `<option value="${esc(v.voice)}" ${v.voice === chosen ? 'selected' : ''}>${esc(v.desc)}</option>`).join('')
      : '<option value="">（暂无可用音源）</option>';
    const tabHTML = SERVICES.map(([svc, label]) => {
      const list = svc === 'System' ? sysVoices() : voicesOf(svc);
      const chosen = list.some(v => v.voice === speaker) ? speaker : (list[0]?.voice || '');
      const chosenVoice = list.find(v => v.voice === chosen) || {};
      const noRate = svc === 'Beats' || svc === 'System';   // 节奏音/系统禁用语速语调
      const noPitch = svc === 'System' || svc === 'Beats' || svc === 'Tencent';
      const rateVal = noRate ? 0 : rate, pitchVal = noPitch ? 0 : pitch;
      const styleList = [...new Set(['general', ...String(chosenVoice.styles || '').split(',').filter(Boolean)])];
      const roleList = [...new Set(['Default', ...String(chosenVoice.roles || '').split(',').filter(Boolean)])];
      const rawStyle = chosen === speaker ? style : 'general';
      const rawRole = chosen === speaker ? roleplay : 'Default';
      const azure = svc === 'Azure' ? `
        <div class="en-vc-row en-vc-split-row">
          <label class="en-vc-label">风格：</label>
          <select class="select en-vc-ctrl en-vc-style" data-vc-style>${styleList.map(x => `<option value="${esc(x)}" ${x === rawStyle ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
          <label class="en-vc-label en-vc-inline-label">强度：</label>
          <input class="input en-vc-num" type="number" step="0.1" min="0.1" max="2" data-vc-degree value="${esc(degree)}">
        </div>
        <div class="en-vc-row">
          <label class="en-vc-label">扮演：</label>
          <select class="select en-vc-ctrl" data-vc-role>${roleList.map(x => `<option value="${esc(x)}" ${x === rawRole ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
          <span class="en-vc-key" data-vc-role-key></span>
        </div>` : '';
      return `<div class="en-vc-tab" data-vc-tab="${svc}" ${svc === engine ? '' : 'hidden'}>
        <div class="en-vc-row en-vc-voice-row">
          <label class="en-vc-label">音源名：</label>
          <select class="select en-vc-ctrl" data-vc-voice>${optsHTML(list, chosen)}</select>
          <span class="en-vc-key" data-vc-key>${esc(chosen)}</span>
        </div>
        ${azure}
        <div class="en-vc-row">
          <label class="en-vc-label">语速：</label>
          <input class="en-vc-range" type="range" min="-500" max="500" step="10" value="${rateVal}" data-vc-rate ${noRate?'disabled':''}>
          <input class="input en-vc-num" type="number" min="-500" max="500" step="10" value="${rateVal}" data-vc-rate-num ${noRate?'disabled':''}>
        </div>
        <div class="en-vc-row">
          <label class="en-vc-label">语调：</label>
          <input class="en-vc-range" type="range" min="-500" max="500" step="10" value="${pitchVal}" data-vc-pitch ${noPitch?'disabled':''}>
          <input class="input en-vc-num" type="number" min="-500" max="500" step="10" value="${pitchVal}" data-vc-pitch-num ${noPitch?'disabled':''}>
        </div>
      </div>`;
    }).join('');
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg en-vc-dlg" role="dialog" aria-modal="true" aria-label="选择音源">
        <div class="en-vc-head">
          <div class="en-vc-title"><b>选择音源</b><span class="en-vc-sub">${esc(name)} · ${esc(subtype)}</span></div>
          <button type="button" class="en-vc-close" data-close="1" aria-label="关闭">×</button>
        </div>
        <div class="en-vc-body">
          <div class="en-vc-tabs" role="tablist" aria-label="音源服务">${SERVICES.map(([svc, label]) => `<button type="button" role="tab" data-vc-svc="${svc}" aria-selected="${svc === engine ? 'true' : 'false'}" class="${svc === engine ? 'on' : ''}">${label}</button>`).join('')}</div>
          <div class="en-vc-panel">${tabHTML}</div>
          <fieldset class="en-vc-preview"><legend>测试文本</legend><textarea class="input" data-vc-sample rows="5" placeholder="在这里输入你想要合成的文本！">在这里输入你想要合成的文本！</textarea></fieldset>
          <div class="en-vc-notice" data-vc-notice role="status"></div>
        </div>
        <div class="en-vc-foot"><button type="button" data-vc-ok class="primary">确定</button><button type="button" data-vc-play>试听</button><button type="button" data-vc-save>保存</button><button type="button" data-vc-copy>复制</button></div>
      </div>`;
    document.body.appendChild(host);
    const notice = host.querySelector('[data-vc-notice]');
    let played = false, svc = engine;
    const tab = (s) => host.querySelector(`[data-vc-tab="${s}"]`);
    const sel = (s) => tab(s)?.querySelector('[data-vc-voice]');
    const key = (s) => tab(s)?.querySelector('[data-vc-key]');
    const fillAzure = (voiceId, preferStyle, preferRole) => {
      const t = tab('Azure'); if (!t) return;
      const v = voicesOf('Azure').find(x => x.voice === voiceId);
      const st = t.querySelector('[data-vc-style]'), ro = t.querySelector('[data-vc-role]');
      if (!st || !ro) return;
      const styleList = [...new Set(['general', ...String(v?.styles || '').split(',').filter(Boolean)])];
      const roleList = [...new Set(['Default', ...String(v?.roles || '').split(',').filter(Boolean)])];
      const curStyle = styleList.includes(preferStyle) ? preferStyle : (styleList.includes(st.value) ? st.value : 'general');
      const curRole = roleList.includes(preferRole) ? preferRole : (roleList.includes(ro.value) ? ro.value : 'Default');
      st.innerHTML = styleList.map(x => `<option value="${esc(x)}" ${x === curStyle ? 'selected' : ''}>${esc(x)}</option>`).join('');
      ro.innerHTML = roleList.map(x => `<option value="${esc(x)}" ${x === curRole ? 'selected' : ''}>${esc(x)}</option>`).join('');
    };
    const clickSvc = (s) => {
      svc = s;
      host.querySelectorAll('[data-vc-svc]').forEach(b => { const on = b.dataset.vcSvc === s; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
      host.querySelectorAll('[data-vc-tab]').forEach(p => { p.hidden = p.dataset.vcTab !== s; });
      const cur = sel(s)?.value || '';
      if (key(s)) key(s).textContent = cur;
      notice.textContent = s === 'System' ? '系统音源：试听使用本机语音，不连接外部配音服务。'
        : s === 'Beats' ? '节奏音：使用内置节奏音或音效名；语速、语调固定。'
        : '当前引擎保存音源与参数；试听使用本机系统语音，不连接外部配音服务。';
    };
    host.querySelectorAll('[data-vc-svc]').forEach(b => b.onclick = () => clickSvc(b.dataset.vcSvc));
    // 音源下拉 → 显示 key + 刷新 Azure 风格/扮演
    host.querySelectorAll('[data-vc-voice]').forEach(s => s.onchange = () => {
      const s0 = s.closest('[data-vc-tab]').dataset.vcTab;
      if (key(s0)) key(s0).textContent = s.value;
      if (s0 === 'Azure') {
        const dg = tab('Azure')?.querySelector('[data-vc-degree]');
        if (dg) dg.value = '1.0';
        fillAzure(s.value, 'general', 'Default');
      }
    });
    // 滑块 ↔ 数字框同步
    [['rate','rate-num'], ['pitch','pitch-num']].forEach(([a, b]) => {
      host.querySelectorAll(`[data-vc-${a}]`).forEach(r => r.oninput = () => {
        const t = r.closest('[data-vc-tab]');
        const n = t.querySelector(`[data-vc-${b}]`); if (n) n.value = r.value;
      });
      host.querySelectorAll(`[data-vc-${b}]`).forEach(n => n.onchange = () => {
        const t = n.closest('[data-vc-tab]');
        const r = t.querySelector(`[data-vc-${a}]`); if (r) r.value = n.value;
      });
    });
    const build = () => {
      const v = sel(svc)?.value?.trim() || '';
      if (!v) return '';
      const rr = parseInt(tab(svc)?.querySelector('[data-vc-rate-num]')?.value, 10) || 0;
      const pp = parseInt(tab(svc)?.querySelector('[data-vc-pitch-num]')?.value, 10) || 0;
      // 写入角色表的 SpeechRate/PitchRate
      setCharCell(name, subtype, 'SpeechRate', String(rr));
      setCharCell(name, subtype, 'PitchRate', String(pp));
      if (svc === 'Azure') {
        const st = tab('Azure').querySelector('[data-vc-style]').value || 'general';
        const dg = tab('Azure').querySelector('[data-vc-degree]').value || '1.0';
        const rp = tab('Azure').querySelector('[data-vc-role]').value || 'Default';
        return `Azure::${v}:${st}:${dg}:${rp}`;
      }
      return `${svc}::${v}`;
    };
    const refreshSystem = () => {
      const s = tab('System'); if (!s) return;
      const list = sysVoices(), box = s.querySelector('[data-vc-voice]'); if (!list.length) return;
      const prev = box.value;
      const pick = list.some(v => v.voice === prev) ? prev : (list.some(v => v.voice === speaker) ? speaker : list[0].voice);
      box.innerHTML = optsHTML(list, pick);
      box.value = pick;
      if (key('System')) key('System').textContent = pick;
    };
    const onKey = (e) => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => {
      synth?.removeEventListener?.('voiceschanged', refreshSystem);
      document.removeEventListener('keydown', onKey, true);
      if (played) MW.Sound?.cancelSpeak?.();
      host.remove();
    };
    document.addEventListener('keydown', onKey, true);
    host.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
    synth?.addEventListener?.('voiceschanged', refreshSystem);
    clickSvc(engine);
    setTimeout(() => { if (host.isConnected) (sel(engine) || host.querySelector('[data-vc-ok]'))?.focus({ preventScroll: true }); }, 0);
    host.querySelector('[data-vc-ok]').onclick = () => {
      const v = build(); if (!v) return MW.toast('音源不能为空', 'warn');
      setCharCell(name, subtype, 'Voice', v); close(); render(); MW.toast('语音已写入角色表', 'ok', 1500);
    };
    host.querySelector('[data-vc-copy]').onclick = () => {
      const v = build() || cur;
      copyText([v, tab(svc)?.querySelector('[data-vc-rate-num]')?.value || 0, tab(svc)?.querySelector('[data-vc-pitch-num]')?.value || 0].join('\t'));
    };
    host.querySelector('[data-vc-play]').onclick = () => {
      const text = host.querySelector('[data-vc-sample]').value.trim();
      if (!text) return notice.textContent = '请先填写试听内容。';
      if (!MW.S.sound || !MW.S.volume) return notice.textContent = '请先打开声音并调高音量。';
      if (MW.S.playing) MW.pause();
      const local = svc === 'System', voice = local ? sel('System')?.value : '';
      played = !!MW.Sound.speak(text, name, parseInt(tab(svc)?.querySelector('[data-vc-rate-num]')?.value, 10) || 0, 0, local ? voice : '', true);
      notice.textContent = played ? '试听已提交 · ' + (local && voice ? voice : '系统默认语音') + '，不会写入剧本。' : '系统语音不可用，请检查本机语音设置。';
    };
    host.querySelector('[data-vc-save]').onclick = () => {
      const text = host.querySelector('[data-vc-sample]').value.trim();
      if (!text) return notice.textContent = '请先填写试听内容。';
      notice.textContent = '保存功能：请点「复制」取得音源参数，再粘贴到外部配音工具生成录音文件。';
    };
  }

  function validCharName(s) {
    return /^[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af .\-]*$/.test(String(s || '').trim());
  }
  async function renameChar(name) {
    const v = await MW.native.prompt('新的角色名（会同步更新台词与角色表引用）', name, '重命名角色');
    if (!v || v === name) return;
    if (!validCharName(v)) return MW.toast('名字只能用文字/数字/空格/下划线/连字符/点', 'warn');
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = head.indexOf('Name');
    lines.forEach((l, i) => {
      if (i === 0) return;
      const c = l.split('\t');
      if (c[ni] === name) { c[ni] = v; lines[i] = c.join('\t'); }
    });
    const doc = MW.S.doc;
    let nextRgl;
    try {
      const r = await MW.api.rename(doc, 'character', name, v);
      nextRgl = r.rgl;
    } catch (e) {
      return MW.toast('重命名角色失败（未做任何修改）：' + (e && e.message ? e.message : e), 'err', 3800);
    }
    if (MW.mark) MW.mark('重命名角色');
    commitChars(lines);
    doc.rgl = nextRgl;
    // portraits
    const p = doc.portraits || {};
    if (p[name]) { p[v] = p[name]; delete p[name]; }
    // 页签
    const tab = S.tabs.find((x) => x.id === 'char-' + name);
    if (tab) { tab.id = 'char-' + v; tab.name = v; S.active = tab.id; }
    if (S.selDiff && S.selDiff.name === name) S.selDiff.name = v;
    MW.S.ui.dirty = true;
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    render();
    MW.toast('角色已重命名，台词引用已同步', 'ok', 1800);
  }
  async function renameDiff(name, old) {
    if (old === 'default') return MW.toast('default 是初始立绘，不能重命名', 'warn');
    const v = await MW.native.prompt('新的差分名（会同步更新台词）', old, '重命名差分');
    if (!v || v === old) return;
    if (String(v).trim().toLowerCase() === 'default') return MW.toast('default 是初始立绘名，不能占用', 'warn');
    if (!validCharName(v)) return MW.toast('差分名只能用文字/数字/空格/下划线/连字符/点', 'warn');
    if (diffsOf(name).indexOf(v) >= 0) return MW.toast('这个差分名已存在', 'warn');
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = Math.max(0, head.indexOf('Name'));
    const si = head.indexOf('Subtype');
    lines.forEach((l, i) => {
      if (i === 0) return;
      const c = l.split('\t');
      if (c[ni] === name && (c[si] || 'default') === old) { c[si] = v; lines[i] = c.join('\t'); }
    });
    const doc = MW.S.doc;
    let nextRgl;
    try {
      const r = await MW.api.rename(doc, 'subtype', old, v, { charName: name });
      nextRgl = r.rgl;
    } catch (e) {
      return MW.toast('重命名差分失败（未做任何修改）：' + (e && e.message ? e.message : e), 'err', 3800);
    }
    if (MW.mark) MW.mark('重命名差分');
    commitChars(lines);
    doc.rgl = nextRgl;
    const p = doc.portraits || {};
    if (p[name] && p[name][old] != null) { p[name][v] = p[name][old]; delete p[name][old]; }
    if (S.selDiff && S.selDiff.name === name && S.selDiff.diff === old) S.selDiff.diff = v;
    MW.S.ui.dirty = true;
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    render();
    MW.toast('差分已重命名，台词引用已同步', 'ok', 1800);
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

  /* ---------- 剧本文件切换（修掉 source 被置空的 bug）与顺序/删除 ---------- */
  function openEpisodeMenu(e, ep) {
    if (!MW.showContext) return;
    const eps = MW.S.episodes || [];
    const idx = eps.indexOf(ep);
    const cur = currentEp() === ep;
    const canMove = eps.length > 1 && idx >= 0;
    const playing = !!(MW.S && MW.S.playing);
    const items = [
      { label: '切换到此剧本', icon: 'note', disabled: cur || !eps.length, action: () => openEpisode(ep) },
      { sep: true },
      { label: '上移', icon: 'arrow-up', disabled: !canMove || idx <= 0, action: () => moveEpisode(ep, -1) },
      { label: '下移', icon: 'arrow-down', disabled: !canMove || idx >= eps.length - 1, action: () => moveEpisode(ep, 1) },
      { label: '删除', icon: 'trash', danger: true, disabled: !eps.length || eps.length <= 1, action: () => deleteEpisode(ep) },
      { sep: true },
      { label: playing ? '暂停' : '播放', kbd: 'Space', icon: playing ? 'pause' : 'play', action: () => MW.togglePlay && MW.togglePlay() },
      { label: '保存工程', kbd: 'Ctrl+S', icon: 'save', action: () => MW.saveProject && MW.saveProject() },
      { label: '导出…', kbd: 'Ctrl+E', icon: 'export', action: () => MW.Dialogs && MW.Dialogs.openExport && MW.Dialogs.openExport() },
      { sep: true },
      { label: '重绘当前画面', icon: 'refresh', action: () => { if (MW.Stage) { MW.Stage.invalidate && MW.Stage.invalidate(); MW.Stage.draw && MW.S && MW.Stage.draw(MW.S.time); } } },
      { label: '设置…', icon: 'settings', action: () => MW.Dialogs && MW.Dialogs.openSettings && MW.Dialogs.openSettings() },
    ];
    MW.showContext(e.clientX, e.clientY, items);
  }

  async function moveEpisode(ep, dir) {
    const eps = [...(MW.S.episodes || [])];
    const i = eps.indexOf(ep), j = i + dir;
    if (i < 0 || j < 0 || j >= eps.length) return;
    const prev = [...eps];
    const [item] = eps.splice(i, 1);
    eps.splice(j, 0, item);
    MW.S.episodes = eps;
    if (MW.S.source) MW.S.source.episodes = eps;
    render();
    const label = dir < 0 ? '已上移' : '已下移';
    const bundle = MW.S.localBundle;
    const canPersist = (bundle && bundle.name) || MW.S.source?.path;
    if (!canPersist) return MW.toast(`${label}「${ep}」`, 'ok', 1600);
    try {
      const r = bundle && bundle.name
        ? await MW.api.projectEpisodes('reorder', { order: eps })
        : await MW.api.rgpjEpisodes('reorder', { order: eps });
      if (MW.S.episodes !== eps) return; // 期间又改了列表，以更新的列表为准
      if (bundle) bundle.episodes = eps;
      render();
      MW.toast(`${label}「${ep}」` + (r?.backup ? '（原工程已备份）' : ''), 'ok', 1800);
    } catch (err) {
      if (MW.S.episodes === eps) {
        MW.S.episodes = prev;
        if (MW.S.source) MW.S.source.episodes = prev;
        if (bundle) bundle.episodes = prev;
        render();
      }
      MW.toast('调整剧本顺序失败：' + (err && err.message ? err.message : err), 'err', 3200);
    }
  }

  async function deleteEpisode(ep) {
    const eps = [...(MW.S.episodes || [])];
    const idx = eps.indexOf(ep);
    if (idx < 0) return;
    if (eps.length <= 1) return MW.toast('至少保留一个剧本，不能删除最后一个', 'warn', 2600);
    const src = MW.S.source;
    const bundle = MW.S.localBundle;
    const cur = currentEp() === ep;
    const msg = cur
      ? `删除当前正在编辑的剧本「${ep}」？\n会先备份原 .rgpj，再删除这一集并切换到其他剧本；未保存的当前改动会丢弃。`
      : `从剧本文件列表删除「${ep}」？\n会先备份原 .rgpj，再删除这一集；此操作无法撤销。`;
    if (!await MW.native.confirm(msg, '删除剧本')) return;
    const target = eps[idx + 1] || eps[idx - 1] || '';
    let removed = true;
    if (bundle?.name) {
      try {
        const r = await MW.api.projectEpisodes('delete', { episode: ep });
        removed = !!r?.removed;
      } catch (err) {
        return MW.toast('删除剧本失败：' + (err && err.message ? err.message : err), 'err', 3400);
      }
    } else if (src?.path) {
      try {
        const r = await MW.api.rgpjEpisodes('delete', { episode: ep });
        removed = !!r?.removed;
      } catch (err) {
        return MW.toast('删除剧本失败：' + (err && err.message ? err.message : err), 'err', 3400);
      }
    }
    const remaining = eps.filter((n) => n !== ep);
    MW.S.episodes = remaining;
    if (src) src.episodes = remaining;
    if (bundle) bundle.episodes = remaining;
    const removedTab = S.tabs.find((t) => t.kind === 'script' && t.ep === ep);
    if (removedTab) {
      const ti = S.tabs.indexOf(removedTab);
      S.tabs.splice(ti, 1);
      if (!cur && S.active === removedTab.id) S.active = S.tabs[Math.max(0, ti - 1)]?.id || S.active;
    }
    if (cur && (bundle?.name || src?.path) && target) {
      await openEpisode(target, { skipConfirm: true });
      return;
    }
    render();
    MW.emit('doc');
    MW.toast(`已删除剧本「${ep}」` + (removed && src?.path ? '（原工程已备份）' : ''), 'ok', 2200);
  }

  async function openEpisode(ep, opts = {}) {
    if (!ep) return;
    const src = MW.S.source;
    const bundle = MW.S.localBundle;
    const cur = currentEp();
    const id = 'script-' + ep;
    if (ep === '当前剧本' && !cur) { S.lineSel=MW.S.selection.line; openTab({id:'script-current',kind:'script',ep:''});return; }
    if (ep === cur) {
      activateScript(ep);
      render();
      return;
    }
    let canBundle = !!(bundle?.name && (!bundle.episodes?.length || bundle.episodes.includes(ep)));
    const canRgpj = !!(src && src.path);
    if (!canBundle && !canRgpj) {
      MW.toast('当前文档不是多剧本工程，只能查看当前剧本', 'warn', 2600);
      if (!S.tabs.some((t) => t.id === id)) S.tabs.push({ id, kind: 'script', ep });
      S.active = id;
      render();
      return;
    }
    if(!opts.skipConfirm){
      // 各期剧本都在同一份 .emprojects 工程文件里：切集前把当前集的改动静默写回工程，
      // 这样来回切集不会误弹“工程未保存”，也不会丢掉刚编辑的内容。
      if (MW.hasUnsavedDocChanges?.() && MW.S.doc && !MW.S.ui.previewDoc) {
        try {
          await MW.saveProject(true);
          const lb = MW.S.localBundle;
          canBundle = !!(lb?.name && (!lb.episodes?.length || lb.episodes.includes(ep)));
        } catch (e) {
          MW.toast('切集前保存当前剧本失败：' + (e && e.message ? e.message : e), 'warn', 3600);
        }
      }
      if(!await MW.confirmReplace())return;
    }
    MW.toast('正在切换到 ' + ep + ' …', 'ok', 1500);
    // 切集前把当前集页签的内容存成快照（多页签并存，读旧集不乱）
    if (cur && MW.S.doc) {
      const oldTab = S.tabs.find((x) => x.kind === 'script' && x.ep === cur);
      if (oldTab) oldTab.rgl = MW.S.doc.rgl;
    }
    try {
      const bundleName = MW.S.localBundle?.name || bundle?.name || '';
      const r = canBundle
        ? await MW.replaceProject(()=>MW.api.load(bundleName,ep),{keepTabs:true,keepSource:canRgpj})
        : await MW.replaceProject(()=>MW.api.rgpjOpen(src.path,ep),{source:true,keepTabs:true});
      if(!r)return;
      const realEp = r.episode || ep;
      const nid = 'script-' + realEp;
      if (!S.tabs.some((t) => t.id === nid)) S.tabs.push({ id: nid, kind: 'script', ep: realEp });
      S.active = nid;
      S.lineSel = 0; S.sel = null; S.selDiff = null;
      syncMedia();
      render();
      if(MW.S.mode==='normal') MW.emit('script-selected',{episode:realEp});
      MW.toast('已切换到 ' + (currentEp() || realEp), 'ok', 1800);
    } catch (e) {
      MW.toast('切集失败：' + (e && e.message ? e.message : e), 'err', 3200);
    }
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
    if (t0?.type === 'Video') {
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
      if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey && S.videoSel) {
        const inp = root.querySelector('#enVideoName');
        if (inp) { e.preventDefault(); inp.focus(); inp.select(); }
        return;
      }
      if (e.key === 'Delete' && !e.ctrlKey && !e.altKey && !e.metaKey && S.videoSel) {
        e.preventDefault();
        void deleteVideo(S.videoSel);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const list = videoList();
        if (!list.length) return;
        const idx = Math.max(0, list.findIndex((v) => v.path === S.videoSel));
        const nx = Math.max(0, Math.min(list.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)));
        S.videoSel = list[nx].path;
        render();
        root.querySelector(`.en-card[data-video-path="${CSS.escape(S.videoSel)}"]`)?.scrollIntoView({ block: 'nearest' });
        e.preventDefault();
      }
      return;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    if (e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (t0?.kind === 'media' && S.sel) { e.preventDefault(); void act('rename'); return; }
      if (t0?.kind === 'char' && S.selDiff) { e.preventDefault(); void act('renameDiff'); return; }
    }
    if (e.key === 'Escape') {
      if(t0?.kind==='char' && pickedDiffs.size){pickedDiffs.clear();diffAnchor='';render();return;}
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
        // 普通模式左树/页签/属性必须跟随 doc 更新（导入、改名、切集后不再停在旧数据）
        clearTimeout(MW._normRenderTimer);
        MW._normRenderTimer = setTimeout(() => { try { render(); } catch (e) { console.error(e); } }, 120);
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
