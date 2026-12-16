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
    Sprite:     { label: '精灵',     color: '#d4529c', icon: 'user',   editor: 'Animation' },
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
  ];
  const VARIANTS = {
    Pos:        [{ t: 'FreePos', n: '位置' }, { t: 'PosGrid', n: '点网格' }, { t: 'BezierCurve', n: '曲线' }],
    Text:       [{ t: 'Text', n: '字体' }, { t: 'StrokeText', n: '描边字体' }, { t: 'RichText', n: '富文本' }, { t: 'HPLabel', n: '血条标签' }],
    Bubble:     [{ t: 'Bubble', n: '气泡' }, { t: 'Balloon', n: '气球' }, { t: 'DynamicBubble', n: '动态气泡' }, { t: 'ChatWindow', n: '聊天窗' }],
    Animation:  [{ t: 'Animation', n: '立绘' }, { t: 'Sprite', n: '精灵' }, { t: 'GroupedAnimation', n: '组合立绘' }, { t: 'BuiltInAnimation', n: '内置动画' }],
    Background: [{ t: 'Background', n: '背景' }],
    Audio:      [{ t: 'Audio', n: '音效' }, { t: 'BGM', n: '背景音乐' }],
  };
  /* 官方 NewElementCommand 的按钮表（GUI_TableStruct_ZH.py:3558-3668） */
  const NEW_BUTTONS = {
    Pos: [{ t: 'Pos', n: '固定点' }, { t: 'FreePos', n: '自由点' }, { t: 'PosGrid', n: '点网格' }, { t: 'BezierCurve', n: '曲线' }],
    Text: [{ t: 'Text', n: '字体' }, { t: 'StrokeText', n: '描边字体' }, { t: 'RichText', n: '富文本' }, { t: 'HPLabel', n: '血条标签' }],
    Bubble: [{ t: 'Bubble', n: '气泡' }, { t: 'Balloon', n: '气球' }, { t: 'DynamicBubble', n: '动态气泡' }, { t: 'ChatWindow', n: '聊天窗' }],
    Animation: [{ t: 'Animation', n: '立绘' }, { t: 'Sprite', n: '精灵' }],
    Background: [{ t: 'Background', n: '背景' }],
    Audio: [{ t: 'Audio', n: '音效' }, { t: 'BGM', n: '背景音乐' }],
  };
  const PAGE = 400;

  const S = {
    media: [], q: '', qRegex: false, charQ: '', scriptQ: '',
    tabs: [], active: '', sel: null, selDiff: null,
    filter: '', normalOnly: false, swapFrom: null,
    pickPos: false, pickKey: 'pos', lineSel: 0, page: 0,
    charOpen: {}, fold: {}, groupFold: {}, menu: null, ready: false,
    ipwSel: null, multi: [], attrClip: null, clipMedia: [], fixed: null, canvasFull: false,
  };
  let root = null;
  let drag = null;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const icon = (id, cls) => `<svg class="${cls || ''}"><use href="#i-${id}"/></svg>`;

  /* ---------------- 媒体定义解析（前端直读，改完即时生效） ---------------- */
  function splitTop(s) {
    // 按顶层逗号切分；尊重引号与 () [] {} 嵌套
    const parts = [];
    let depth = 0, cur = '', quote = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        cur += ch;
        if (ch === quote && s[i - 1] !== '\\') quote = '';
        continue;
      }
      if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      if (ch === ')' || ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    return parts;
  }
  function parseVal(v) {
    v = String(v).trim();
    if (v === 'true' || v === 'True') return true;
    if (v === 'false' || v === 'False') return false;
    if (v === 'None' || v === 'null') return null;
    if (v === 'NA') return 'NA';
    if (/^'(.*)'$/s.test(v) || /^"(.*)"$/s.test(v)) return v.slice(1, -1).replace(/\\'/g, "'").replace(/\\"/g, '"');
    if (v.charAt(0) === '$') return v; // 对象引用，原样保留
    if ((v.charAt(0) === '(' && v.endsWith(')')) || (v.charAt(0) === '[' && v.endsWith(']'))) {
      const inner = v.slice(1, -1).trim();
      if (!inner) return [];
      return splitTop(inner).map(parseVal);
    }
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  }
  // 命名和位置参数共用分词。路径里的等号不是参数名，编辑时保留原来的空格。
  function mediaArgs(body,type){
    let pos=0,base=0;
    return splitTop(body).map(part=>{
      const head=part.match(/^\s*([a-zA-Z_]\w*)\s*=\s*/);
      const offset=head?head[0].length:part.length-part.trimStart().length;
      const raw=part.slice(offset).trimEnd(),start=base+offset;base+=part.length+1;
      const key=head?head[1]:part.trim()&&!['Pos','FreePos'].includes(type)?MEDIA_DEFAULTS[type]?.[pos++]?.[0]:null;
      return {key,raw,start,end:start+raw.length};
    });
  }
  function splitArgs(body,type) {
    const out={};
    for(const arg of mediaArgs(body,type))if(arg.key)out[arg.key]=parseVal(arg.raw);
    return out;
  }
  function parseMediaText(text) {
    const out = [];
    String(text || '').split('\n').forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.charAt(0) === '#') return;
      const m = line.match(/^([^=]+?)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/);
      if (!m) return;
      out.push({ name: m[1].trim(), type: m[2], args: splitArgs(m[3],m[2]), line: i });
    });
    return out;
  }
  function groupMedia() {
    const g = {};
    S.media.forEach((m) => {
      const ed = TYPE_META[m.type]?.editor;
      if (!ed) return;
      (g[ed] = g[ed] || []).push(m);
    });
    return g;
  }

  /* ---------------- 写入媒体参数 ---------------- */
  function ser(v) {
    if (v === null || v === undefined) return 'None';
    if (Array.isArray(v)) {
      const nums = v.length > 0 && v.every((x) => typeof x === 'number');
      return nums ? '(' + v.map(ser).join(',') + ')' : '[' + v.map(ser).join(',') + ']';
    }
    // 原版 value_parser 只认首字母大写的 True/False；小写会被误当作对象引用
    if (typeof v === 'boolean') return v ? 'True' : 'False';
    if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
    const s = String(v);
    if (s.charAt(0) === '$') return s.slice(1); // 引用对象导出时不带 $
    if (s === 'NA') return "'NA'";
    return "'" + s.replace(/'/g, "\\'") + "'";
  }
  /** 在媒体行里找到某个顶层 key=value 的 value 起止位置；缺失返回 null */
  function argRange(line, key) {
    const open = line.indexOf('(');
    if (open < 0) return null;
    const body = line.slice(open + 1, line.lastIndexOf(')'));
    const type=line.slice(0,open).split('=').pop().trim();
    const arg=mediaArgs(body,type).findLast(x=>x.key===key);
    if(arg)return {start:open+1+arg.start,end:open+1+arg.end};
    return null;
  }
  function patchMediaText(text, name, key, value, type) {
    const lines = String(text || '').split('\n');
    let hit = -1;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^([^=]+?)\s*=/);
      if (m && m[1].trim() === name) { hit = i; break; }
    }
    if (hit < 0) return null;
    let line = lines[hit];
    if (type) {
      line = line.replace(/=\s*[A-Za-z_]\w*\s*\(/, '= ' + type + '(');
      // 原版不接受 type='X' 冗余参数：切换类型时直接删掉（含相邻逗号）
      line = line.replace(/,\s*type\s*=\s*'[^']*'/g, '')
                 .replace(/type\s*=\s*'[^']*'\s*,\s*/g, '');
    }
    // Pos/FreePos 原版只接受位置参数：FreePos(988,121)，不能写 pos=(...)
    const mtype = (line.match(/=\s*([A-Za-z_]\w*)\s*\(/) || [])[1] || '';
    if (key && (mtype === 'Pos' || mtype === 'FreePos')) {
      const pos = key === 'pos' ? value : null;
      if (pos != null) {
        const args = Array.isArray(pos) ? pos.join(',') : String(pos);
        line = line.replace(/=\s*[A-Za-z_]\w*\s*\([^)]*\)/, '= ' + mtype + '(' + args + ')');
        lines[hit] = line;
        return lines.join('\n');
      }
      return lines.join('\n'); // Pos/FreePos 没有其他可改参数
    }
    if (key) {
      const r = argRange(line, key);
      if (r) line = line.slice(0, r.start) + ser(value) + line.slice(r.end);
      else {
        const close = line.lastIndexOf(')');
        const pre = line.slice(0, close).replace(/\s+$/, '');
        const comma = /,$/.test(pre) ? '' : ',';
        line = pre + comma + key + '=' + ser(value) + line.slice(close);
      }
    }
    // 渐进规范化：任何一次编辑都顺手清掉原版不支持的 type='X' 冗余参数
    line = line.replace(/,\s*type\s*=\s*'[^']*'/g, '')
               .replace(/type\s*=\s*'[^']*'\s*,\s*/g, '');
    lines[hit] = line;
    return lines.join('\n');
  }
  /* ===== 官方 20 类媒体默认值（ScriptParser.type_keyword_default） ===== */
  const MEDIA_DEFAULTS = {
    Pos: [['pos', [100, 100]]],
    FreePos: [['pos', [100, 100]]],
    PosGrid: [['pos', [100, 100]], ['end', [300, 300]], ['x_step', 2], ['y_step', 2]],
    BezierCurve: [['pos', [100, 100]], ['control_left', [[100, 100]]], ['control_right', [[-100, -100]]], ['anchor', [[400, 400]]], ['frame_point', [30]], ['speed_formula', ['linear']]],
    Text: [['fontfile', ''], ['fontsize', 40], ['color', [0, 0, 0, 255]], ['line_limit', 20], ['label_color', 'Lavender']],
    StrokeText: [['fontfile', ''], ['fontsize', 40], ['color', [0, 0, 0, 255]], ['line_limit', 20], ['edge_color', [255, 255, 255, 255]], ['edge_width', 1], ['projection', 'C'], ['label_color', 'Lavender']],
    RichText: [['fontfile', ''], ['fontsize', 40], ['color', [0, 0, 0, 255]], ['line_limit', 20], ['scale', 1], ['sub_key', ['Key1']], ['sub_icon', ['@/icon_sample.png']], ['label_color', 'Lavender']],
    HPLabel: [['fontfile', ''], ['fontsize', 40], ['color', [0, 0, 0, 255]], ['marker', 'A/B'], ['fg_path', ''], ['bg_path', ''], ['align', 'left'], ['width', 0], ['repeat', 2], ['label_color', 'Lavender']],
    Bubble: [['filepath', null], ['scale', 1], ['Main_Text', null], ['Header_Text', null], ['pos', [0, 0]], ['mt_pos', [100, 100]], ['mt_rotate', 0], ['ht_pos', [0, 0]], ['ht_rotate', 0], ['ht_target', 'Name'], ['align', 'left'], ['vertical_align', 'top'], ['head_align', 'left'], ['line_distance', 1.5], ['line_num_est', 4], ['label_color', 'Lavender']],
    Balloon: [['filepath', null], ['scale', 1], ['Main_Text', null], ['Header_Text', [null]], ['pos', [0, 0]], ['mt_pos', [100, 100]], ['mt_rotate', 0], ['ht_pos', [[0, 0]]], ['ht_rotate', [0]], ['ht_target', ['Name']], ['align', 'left'], ['vertical_align', 'top'], ['head_align', ['left']], ['line_distance', 1.5], ['line_num_est', 4], ['label_color', 'Lavender']],
    DynamicBubble: [['filepath', null], ['scale', 1], ['Main_Text', null], ['Header_Text', null], ['pos', [0, 0]], ['mt_pos', [100, 100]], ['mt_end', [200, 200]], ['ht_pos', [0, 0]], ['ht_target', 'Name'], ['fill_mode', 'stretch'], ['fit_axis', 'free'], ['line_distance', 1.5], ['label_color', 'Lavender']],
    ChatWindow: [['filepath', null], ['scale', 1], ['sub_key', ['Key1']], ['sub_Bubble', [null]], ['sub_Anime', [null]], ['sub_align', ['left']], ['pos', [0, 0]], ['sub_pos', [100, 100]], ['sub_end', [200, 200]], ['am_left', 50], ['am_right', 250], ['sub_distance', 0], ['label_color', 'Lavender']],
    Background: [['filepath', 'black'], ['scale', 1], ['pos', [0, 0]], ['label_color', 'Lavender']],
    Animation: [['filepath', ''], ['scale', 1], ['pos', [100, 100]], ['tick', 1], ['loop', true], ['label_color', 'Lavender']],
    Sprite: [['filepath', ''], ['eyepath', null], ['mouthpath', null], ['scale', 1], ['pos', [100, 100]], ['tick', 1], ['blink_mean', 4], ['blink_std', 1], ['label_color', 'Lavender']],
    Audio: [['filepath', ''], ['volume', 100], ['label_color', 'Caribbean']],
    BGM: [['filepath', ''], ['volume', 100], ['loop', true], ['label_color', 'Caribbean']],
  };
  function uniqueMediaName(base) {
    let name = base;
    while (S.media.some((m) => m.name === name)) name += '_new';
    return name;
  }
  function samplePath(type) {
    const hit = S.media.find((m) => m.type === type && m.args && m.args.filepath && String(m.args.filepath) !== 'black' && String(m.args.filepath) !== 'white');
    return hit ? hit.args.filepath : '';
  }
  function sampleFont() {
    const hit = S.media.find((m) => m.args && m.args.fontfile);
    return hit ? hit.args.fontfile : './assets/SourceHanSansCN-Regular.otf';
  }
  function sampleRef(type, fallback) {
    const hit = S.media.find((m) => m.type === type);
    return hit ? '$' + hit.name : fallback;
  }
  /** 按官方默认值生成一条媒体定义 */
  function makeMediaLine(type, wantedName, filepath) {
    const defs = MEDIA_DEFAULTS[type];
    if (!defs) return null;
    const label = (TYPE_META[type] || {}).label || type;
    const name = uniqueMediaName(wantedName || ('新建' + label));
    const pairs = [];
    defs.forEach(([k, v]) => {
      let val = Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : v;
      if ((k === 'filepath' || k === 'fontfile') && filepath != null) val = filepath;
      if (k === 'filepath' && val === '') val = samplePath(type);
      if (k === 'fontfile' && val === '') val = sampleFont();
      if (k === 'fg_path' || k === 'bg_path') val = val || samplePath('Background');
      if (k === 'Main_Text') val = val || sampleRef('Text', null);
      if (k === 'Header_Text') val = val || sampleRef('Text', null);
      if (k === 'sub_Bubble') {
        const bb = S.media.find((m) => m.type === 'Bubble');
        val = [bb ? '$' + bb.name : null];
      }
      pairs.push([k, val]);
    });
    // 原版不写 type= 冗余参数；Pos/FreePos 用位置参数写法 FreePos(100,100)
    if (type === 'Pos' || type === 'FreePos') {
      const hit = pairs.find(([k]) => k === 'pos');
      const pos = hit ? hit[1] : [100, 100];
      const args = Array.isArray(pos) ? pos.join(',') : String(pos);
      return { name, text: name + ' = ' + type + '(' + args + ')' };
    }
    const body = pairs.map(([k, v]) => k + '=' + ser(v)).join(',');
    return { name, text: name + ' = ' + type + '(' + body + ')' };
  }
  function addMedia(type, filepath, wantedName) {
    const doc = MW.S.doc;
    if (!doc) return null;
    if (!MEDIA_DEFAULTS[type]) { MW.toast('不支持新建 ' + type, 'warn'); return null; }
    const made = makeMediaLine(type, wantedName, filepath);
    if (!made) return null;
    if (MW.mark) MW.mark('新建' + ((TYPE_META[type] || {}).label || type));
    doc.media = String(doc.media || '').replace(/\s*$/, '') + '\n' + made.text;
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    return made.name;
  }
  /** 从系统文件选择框返回的绝对路径导入为媒体定义（链接到原文件，与回声工坊一致）。 */
  function importMediaPaths(type, paths) {
    const doc = MW.S.doc;
    if (!doc || !paths?.length) return;
    const label = (TYPE_META[type] || {}).label || type;
    const used = new Set(S.media.map((m) => m.name));
    const made = paths.map((path) => {
      let name = fileStem(path);
      const base = name;
      for (let i = 2; used.has(name); i++) name = base + '_' + i;
      used.add(name);
      return makeMediaLine(type, name, path);
    }).filter(Boolean);
    if (!made.length) return;
    if (MW.mark) MW.mark('导入' + label);
    doc.media = [String(doc.media || '').trimEnd(), ...made.map((m) => m.text)].filter(Boolean).join('\n');
    MW.S.ui.dirty = true;
    syncMedia();
    S.sel = S.media.find((m) => m.name === made.at(-1).name) || S.sel;
    if (MW.emit) MW.emit('doc');
    if (MW.compileNow) MW.compileNow();
    render();
    MW.toast(`已导入 ${made.length} 个${label}素材`, 'ok', 1800);
  }
  function fileStem(path) {
    const base = String(path || '').replace(/\\/g, '/').split('/').pop() || '';
    const stem = base.replace(/\.[a-z0-9]+$/i, '') || '素材';
    const safe = stem.replace(/[^\w\u4e00-\u9fff-]+/g, '_').replace(/^_+|_+$/g, '') || '素材';
    return /^\d/.test(safe) ? '_' + safe : safe;
  }
  /** 官方 NewElementCommand 右键：从文件批量新增 */
  function batchAdd(type) {
    const label = (TYPE_META[type] || {}).label || type;
    if (['Pos', 'FreePos', 'PosGrid', 'BezierCurve'].indexOf(type) >= 0) {
      return MW.toast('位置类材料没有文件，不能批量新增', 'warn');
    }
    if (!MEDIA_DEFAULTS[type]?.some(([k])=>['filepath','fontfile'].includes(k))) return MW.toast('请选用带文件的素材类型','warn');
    const doc=MW.S.doc, before=doc.media, accept=TYPE_META[type].editor==='Text'?'.ttf,.otf':
      TYPE_META[type].editor==='Audio'?'.wav,.ogg,.mp3,.m4a,.flac':'.jpg,.jpeg,.webp,.png,.gif';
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
  /** 复制一份素材（官方 Ctrl+C/Ctrl+V 的 V 侧） */
  function duplicateMedia(name) {
    const doc = MW.S.doc;
    if (!doc || !name) return null;
    const lines = String(doc.media || '').split('\n');
    const line = lines.find((l) => {
      const m = l.match(/^([^=]+?)\s*=/);
      return m && m[1].trim() === name;
    });
    if (!line) return null;
    let base = name + '_cp';
    let newName = base;
    while (S.media.some((m) => m.name === newName)) newName += '_cp';
    if (MW.mark) MW.mark('复制素材');
    doc.media = String(doc.media || '').replace(/\s*$/, '') + '\n' + line.replace(/^([^=]+?)\s*=/, newName + ' = ');
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    return newName;
  }
  function deleteMedia(name) {
    const doc = MW.S.doc;
    if (!doc) return false;
    if (MW.mark) MW.mark('删除素材');
    const lines = String(doc.media || '').split('\n');
    const idx = lines.findIndex((l) => {
      const m = l.match(/^([^=]+?)\s*=/);
      return m && m[1].trim() === name;
    });
    if (idx < 0) return false;
    lines.splice(idx, 1);
    doc.media = lines.join('\n');
    if (S.sel && S.sel.name === name) S.sel = null;
    S.multi = S.multi.filter((x) => x !== name);
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    return true;
  }
  function patchMedia(name, patch, label) {
    const doc = MW.S.doc;
    if (!doc) return false;
    if (MW.mark) MW.mark(label || '修改素材');
    let text = doc.media;
    Object.keys(patch).forEach((k) => {
      if (k === '__type') text = patchMediaText(text, name, null, null, patch[k]);
      else text = patchMediaText(text, name, k, patch[k]);
    });
    if (text == null) { MW.toast('找不到素材定义：' + name, 'err'); return false; }
    doc.media = text;
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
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
    if (S.media.some((m) => m.name === newName)) return MW.toast('已有同名素材：' + newName, 'warn');
    const mode = MW.Preferences?.current?.renameBroadcast || 'ask';
    const doBroadcast = mode === 'yes' || (mode === 'ask' && await MW.native.confirm(`是否将「${oldName}」→「${newName}」同步广播替换剧本、角色表和引用？\n选「取消」则仅更改媒体定义自身名称。`, '重命名广播'));
    if (!doBroadcast) {
      if (MW.mark) MW.mark('重命名媒体定义（不广播）');
      const re = new RegExp(`^(\\s*)${oldName.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}(\\s*=)`, 'm');
      doc.media = String(doc.media || '').replace(re, `$1${newName}$2`);
      MW.S.ui.dirty = true;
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
      MW.toast('更名失败：' + (e && e.message ? e.message : e), 'err', 4200);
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

  /* ===== 官方媒体排序 / Ctrl+↑↓ 换位（GUI_Container.py:315-336 / 404-430） =====
   * 官方 sort_element 只改显示顺序（源码 TODO 未写回）；摸工坊写回 doc.media 行序，
   * 因为媒体定义是逐行的，顺序即真数据——这样排序才是持久的。
   */
  const collator = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' }) : null;
  function reorderDocMedia(orderedNames) {
    const doc = MW.S.doc;
    if (!doc) return false;
    const lines = String(doc.media).split('\n');
    // 只重排当前分类和筛选命中的槽位；其他分类、注释、空行原位保留。
    const chosen=new Set(orderedNames), slots=[], rowByName=new Map();
    if(chosen.size!==orderedNames.length)return false;
    lines.forEach((line,i)=>{
      const name=line.match(/^([^=]+?)\s*=/)?.[1].trim();
      if(!chosen.has(name))return;
      slots.push(i);rowByName.set(name,line);
    });
    if(slots.length!==chosen.size||rowByName.size!==chosen.size)return false;
    const out=lines.slice();
    slots.forEach((slot,i)=>{out[slot]=rowByName.get(orderedNames[i]);});
    const next = out.join('\n');
    if (next === doc.media) return false;
    if (MW.mark) MW.mark('排序素材');
    doc.media = next;
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    return true;
  }
  function sortMedia(by) {
    const t = activeTab();
    const list = mediaOf(t);
    if (!list || list.length < 2) return MW.toast('当前分类不足两个素材', 'warn');
    const sorted = list.slice().sort((a, b) => {
      if (by === 'type') return String(a.type).localeCompare(String(b.type)) || nameCmp(a.name, b.name);
      if (by === 'label') return String(a.args.label_color || '').localeCompare(String(b.args.label_color || '')) || nameCmp(a.name, b.name);
      return nameCmp(a.name, b.name);
    });
    const changed = reorderDocMedia(sorted.map((m) => m.name));
    render();
    const label = by === 'type' ? '类型' : by === 'label' ? '标签色' : '名称';
    MW.toast(changed ? '已按' + label + '排序' : '已经是排序状态', changed ? 'ok' : 'warn');
  }
  function nameCmp(a, b) { return collator ? collator.compare(a, b) : String(a).localeCompare(String(b)); }
  function moveMedia(dir) {
    const t = activeTab();
    const list = mediaOf(t);
    if (!list || !S.sel) return;
    const idx = list.findIndex((m) => m.name === S.sel.name);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= list.length) return MW.toast(dir < 0 ? '已在最前' : '已在最后', 'warn');
    const order = list.map((m) => m.name);
    const tmp = order[idx]; order[idx] = order[to]; order[to] = tmp;
    if (reorderDocMedia(order)) {
      S.multi = [S.sel.name];
      render();
    }
  }

  /* ===== 官方 Alt+V 粘贴属性（GUI_Container.py:281-313 PasteAttributesDialog） =====
   * 复制源素材属性 → 列出改动项（可切换看全部）→ 勾选 → 写入全部选中目标。
   * 跨类型只写交集字段；不写 name/type/filepath（避免把身份和路径贴过去）。
   */
  const ATTR_SKIP = ['name', 'type', '__type', 'filepath', 'fontfile'];
  /** 官方 attribute_table 的交集思路：只有目标类型也具备的字段才允许粘贴 */
  const ATTR_ALLOWED = {
    Pos: ['pos', 'label_color'], FreePos: ['pos', 'label_color'],
    PosGrid: ['pos', 'end', 'x_step', 'y_step', 'label_color'],
    BezierCurve: ['pos', 'control_left', 'control_right', 'anchor', 'frame_point', 'speed_formula', 'label_color'],
    Text: ['fontfile', 'fontsize', 'color', 'line_limit', 'label_color'],
    StrokeText: ['fontfile', 'fontsize', 'color', 'line_limit', 'edge_color', 'edge_width', 'projection', 'label_color'],
    RichText: ['fontfile', 'fontsize', 'color', 'line_limit', 'scale', 'sub_key', 'sub_icon', 'label_color'],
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
  }
  async function load() {
    try {
      if (MW.S.source?.path && !MW.S.episodes?.length) {
        try { const e = await MW.api.episodes(); if (e && e.episodes) MW.S.episodes = e.episodes; } catch (_) { /* ignore */ }
      }
      if (!MW.S.doc) {
        const r = await MW.api.bootstrap();
        MW.S.doc = r.doc; MW.S.summary = r.summary; MW.S.catalog = r.catalog;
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
      if (root) root.innerHTML = `<div class="en-load-error">加载失败：${esc(e.message)}</div>`;
    }
  }

  /* ---------------- 页签 ---------------- */
  function tabTitle(t) {
    if (t.kind === 'media') return '媒体-' + (EDITORS.find((e) => e.key === t.type) || {}).label;
    if (t.kind === 'char') return '角色-' + t.name;
    return t.ep ? '剧本-' + t.ep : '当前剧本';
  }
  function activateScript(ep){
    const id='script-'+ep;
    if(!S.tabs.some(t=>t.id===id))S.tabs.push({id,kind:'script',ep});
    S.active=id;S.lineSel=MW.S.selection.line;S.sel=S.selDiff=null;S.page=0;
  }
  function ensureTab() {
    if(!S.tabs.length&&MW.S.source?.episode)activateScript(MW.S.source.episode);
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
    S.sel = null; S.selDiff = null; S.page = 0; S.menu = null;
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
    return { left: g('.en-left'), grid: g('.en-grid-wrap'), props: g('.en-props'), script: g('.en-code-scroll') };
  }
  function restoreScroll(sc) {
    const s = (sel, v) => { const el = root.querySelector(sel); if (el && v) el.scrollTop = v; };
    s('.en-left', sc.left); s('.en-grid-wrap', sc.grid);
    s('.en-props', sc.props); s('.en-code-scroll', sc.script);
  }

  function render() {
    if (!root) return;
    syncDiffSelection();
    const sc = captureScroll();
    MW._normEditor?.destroy(); MW._normEditor=null;
    const t = activeTab();
    root.innerHTML = `
      ${leftHTML()}
      ${centerHTML(t)}
      ${rightHTML(t)}
      ${t && t.kind !== 'script' ? footerHTML(t) : ''}
      ${S.menu ? `<div class="en-menu" style="left:${S.menu.x}px;top:${S.menu.y}px">${S.menu.items}</div>` : ''}
    `;
    bind();
    bindAttrDialog();
    MW.hydrateWildcardImgs?.(root);
    restoreScroll(sc);
    // 仅在显示层解析内置逻辑键，保留媒体定义原文，缩略图与舞台共用一套绘制。
    root.querySelectorAll('canvas[data-en-prop]').forEach(cv=>MW.Stage.propThumb(cv,cv.dataset.enProp));
    root.querySelectorAll('canvas[data-en-bg]').forEach((cv) => {
      const frame = MW.Stage.backgroundThumb(cv.dataset.enBg, cv.width, cv.height);
      cv.getContext('2d').drawImage(frame, 0, 0);
    });
    if (t && t.kind === 'script') {
      // 官方交互复刻：剧本页换成真正可编辑区 + TAE（普通模式专用，其它模式不受影响）。
      // 只替换正文容器，保留页签条（否则页签/关闭按钮会被一起冲掉）。
      const full = root.querySelector('.en-center.full');
      if (full && MW.RGLEditor && MW.RGLEditor.mount) {
        const isLive = !t.ep || t.ep === ((MW.S.source && MW.S.source.episode) || '');
        const bar = full.querySelector('.en-tabbar');
        full.innerHTML = '';
        if (bar) full.appendChild(bar);
        if (!isLive) {
          const ro = document.createElement('div');
          ro.className = 'en-readonly';
          ro.innerHTML = `此页签是非当前集（只读快照）· <button data-open="script-${esc(t.ep)}">切回这一集</button>`;
          full.appendChild(ro);
        }
        const wrap = document.createElement('div');
        wrap.className = 'en-editor-wrap';
        const host = document.createElement('div');
        host.className = 'en-editor-host'; host.id = 'enEditorHost';
        wrap.appendChild(host);
        full.appendChild(wrap);
        const ed = MW.RGLEditor.mount(host, {
          value: isLive ? null : String(t.rgl || ''),
          readOnly: !isLive,
          onLine: (n) => { if(isLive && n && MW.S.mode==='normal' && document.activeElement===host.querySelector('textarea') && n!==MW.S.selection.line) { S.lineSel = n; MW.selectLine(n); } },
        });
        if (ed) {
          if (isLive) S.lineSel=MW.S.selection.line;
          if (S.lineSel) ed.setLine(S.lineSel);
          ed.setDiagnostics((MW.S.diags && MW.S.diags.errors) || []);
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
    if (!S.attrDlg) { box.innerHTML = ''; box.style.pointerEvents = 'none'; return; }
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

  /** 编辑器浮层按钮的事件（浮层在 body，需单独绑） */
  function bindEditorRail(scope) {
    const bar = document.querySelector('#rglFindBar');
    if (!bar || bar.dataset.bound) return;
    bar.dataset.bound = '1';
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ract]'); if (!b) return;
      const a = b.dataset.ract;
      const q = document.querySelector('#rglFindQ');
      const r = document.querySelector('#rglFindR');
      const rx = document.querySelector('#rglRegex');
      const ed = MW.RGLEditor && MW.RGLEditor.getInstance && MW.RGLEditor.getInstance();
      if (!ed) return;
      const val = ed.getValue();
      if (a === 'findClose') { bar.hidden = true; return; }
      if (a === 'findNext' && q && q.value) {
        const re = rx && rx.checked ? new RegExp(q.value, 'g') : null;
        let hit = null;
        try { hit = re ? re.exec(val) : { index: val.indexOf(q.value, ed.input.selectionEnd), 0: q.value }; } catch (err) {}
        if (hit && hit.index >= 0) { ed.input.focus(); ed.input.setSelectionRange(hit.index, hit.index + String(hit[0]).length); }
        else MW.toast && MW.toast('没有找到匹配');
      } else if (a === 'replace' || a === 'replaceAll') {
        if (!q || !q.value) return;
        const from = String(r ? r.value : '');
        let next = val;
        try {
          next = rx && rx.checked ? val.replace(new RegExp(q.value, 'g'), from)
            : (a === 'replaceAll' ? val.split(q.value).join(from) : val.replace(q.value, from));
        } catch (err) { MW.toast && MW.toast('正则表达式无效'); return; }
        ed.input.value = next; ed.input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
  }

  function projName() {
    return (MW.S.doc && MW.S.doc.meta && MW.S.doc.meta.name) || '未命名工程';
  }
  function sourceLabel() {
    const s = MW.S.source;
    return s ? `${s.episode || ''}` : '摸工坊示例工程';
  }

  function leftHTML() {
    const g = groupMedia();
    const groups = charGroups();
    const eps = MW.S.episodes?.length ? MW.S.episodes : ['当前剧本'];
    return `
      <aside class="en-left">
        <div class="en-banner">
          <div class="bn-art"></div>
          <div class="bn-name">${esc(projName())}</div>
          <div class="bn-sub">${esc(sourceLabel())}</div>
        </div>
        <div class="en-left-tools">
          <button data-act="save" title="保存工程">${icon('save')}</button>
          <button data-act="settings" title="项目设置">${icon('settings')}</button>
          <button data-act="import" title="导入工程文件">${icon('import')}</button>
          <button data-act="export" title="导出工程文件">${icon('export')}</button>
          <button data-act="exportScripts" title="导出媒体库…（可自选媒体库/角色表/剧本/台词表）" aria-label="导出媒体库或自选内容">${icon('download')}</button>
          <button data-act="relocate" title="找回素材（素材重定位）" aria-label="找回素材">${icon('folder')}</button>
          <button data-act="closeProj" title="关闭工程（回专业模式）">${icon('close')}</button>
        </div>

        <div class="en-sec${S.fold.media ? ' folded' : ''}">
          <div class="en-sec-head" data-fold="media"><i>${icon('chevron-down')}</i>媒体库</div>
          <div class="en-typelist" ${S.fold.media ? 'style="display:none"' : ''}>
            ${EDITORS.map((e) => {
              const n = (g[e.key] || []).length;
              const on = S.tabs.some((t) => t.id === 'media-' + e.key) && S.active === 'media-' + e.key;
              return `<button class="en-type ${on ? 'active' : ''}" data-open="media-${e.key}">
                ${icon(e.icon)}<span>${e.label}</span><em>(${e.hint})</em><i class="c">${n}</i>
              </button>`;
            }).join('')}
          </div>
        </div>

        <div class="en-sec${S.fold.chars ? ' folded' : ''}">
          <div class="en-sec-head" data-fold="chars"><i>${icon('chevron-down')}</i>角色配置
            <button class="add" data-act="allDiffs" title="跨角色筛选、框选和批量修改差分">总表${pickedDiffs.size?` · ${pickedDiffs.size}`:''}</button>
            <button class="add" data-act="newChar" title="新增角色">新增+</button></div>
          ${groups.length > 5 ? `<div class="en-mini-search">${icon('search')}
            <input id="enCharQ" placeholder="筛选角色…" value="${esc(S.charQ || '')}"></div>` : ''}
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
              const cur = MW.S.source && MW.S.source.episode === e;
              return `<button class="en-file ${on ? 'active' : ''}" data-open="script-${esc(e)}" title="${esc(e)}">
                ${icon('note')}<span>${esc(e)}</span>${cur ? '<i class="cur">●</i>' : ''}
              </button>`;
            }).join('') : `<div class="en-file empty">（未载入回声工程）</div>`}
          </div>
        </div>
      </aside>`;
  }

  function charGroups() {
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
    const q = (S.charQ || '').trim();
    if (q) out = out.filter((g) => g.name.indexOf(q) >= 0);
    return out;
  }
  function diffsOf(name) {
    const rows = charsRows().filter((r) => r.Name === name).map((r) => r.Subtype || 'default');
    if (rows.length) return rows;
    const p = (MW.S.doc && MW.S.doc.portraits) || {};
    return Object.keys(p[name] || {});
  }

  /* ===== CharTable 写回（官方 CharTable.new_subtype / delete / rename） ===== */
  function charTableLines() {
    return String((MW.S.doc && MW.S.doc.chars) || '').replace(/\r/g, '').split('\n').filter((l) => l.length);
  }
  function charTableHead() {
    const l = charTableLines();
    return l.length ? l[0].split('\t').map((h) => h.trim()) : ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'];
  }
  function commitChars(lines) {
    if (!MW.S.doc) return;
    MW.S.doc.chars = lines.join('\n');
    MW.S.ui.dirty = true;
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
  }
  function charRowIndex(name, subtype) {
    const lines = charTableLines();
    if (!lines.length) return -1;
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = Math.max(0, head.indexOf('Name'));
    const si = Math.max(0, head.indexOf('Subtype'));
    return lines.findIndex((l, i) => {
      if (i === 0) return false;
      const c = l.split('\t');
      return (c[ni] || '') === name && (c[si] || 'default') === (subtype || 'default');
    });
  }
  function ensureCharHead(lines) {
    const std = ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'];
    if (!lines.length) lines.push(std.join('\t'));
    const head = lines[0].split('\t').map((h) => h.trim());
    const defOf = (k) => (['Animation', 'Bubble', 'Voice'].includes(k) ? 'NA' : (['SpeechRate', 'PitchRate'].includes(k) ? '0' : 'init'));
    std.forEach((k) => {
      if (head.indexOf(k) >= 0) return;
      head.push(k);
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].split('\t');
        while (c.length < head.length - 1) c.push('');
        c.push(defOf(k));
        lines[i] = c.join('\t');
      }
    });
    lines[0] = head.join('\t');
    return head;
  }
  function setCharCell(name, subtype, key, value) {
    const lines = charTableLines();
    if (!lines.length) return false;
    const head = ensureCharHead(lines);
    let ci = head.indexOf(key);
    if (ci < 0) {
      head.push(key); ci = head.length - 1;
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].split('\t');
        while (c.length < head.length - 1) c.push('');
        c.push('');
        lines[i] = c.join('\t');
      }
      lines[0] = head.join('\t');
    }
    let ri = charRowIndex(name, subtype);
    if (ri < 0) return false;
    const cells = lines[ri].split('\t');
    while (cells.length < head.length) cells.push('');
    cells[ci] = value == null ? '' : String(value);
    lines[ri] = cells.join('\t');
    if (MW.mark) MW.mark('修改角色表');
    commitChars(lines);
    return true;
  }
  function addChar(name) {
    const lines = charTableLines();
    const head = ensureCharHead(lines);
    const exists = charsRows().some((r) => r.Name === name);
    if (exists) return name;
    const row = {};
    head.forEach((h) => {
      row[h] = h === 'Name' ? name : h === 'Subtype' ? 'default' : (h === 'Animation' || h === 'Bubble' || h === 'Voice') ? 'NA' : (h === 'SpeechRate' || h === 'PitchRate') ? '0' : 'init';
    });
    if (MW.mark) MW.mark('新增角色');
    lines.push(head.map((h) => row[h]).join('\t'));
    commitChars(lines);
    return name;
  }
  function addDiff(name, subtype) {
    const lines = charTableLines();
    const head = ensureCharHead(lines);
    let sub = subtype || '新建差分';
    while (charsRows().some((r) => r.Name === name && r.Subtype === sub)) sub += '_new';
    const row = {};
    head.forEach((h) => {
      row[h] = h === 'Name' ? name : h === 'Subtype' ? sub : (h === 'Animation' || h === 'Bubble' || h === 'Voice') ? 'NA' : (h === 'SpeechRate' || h === 'PitchRate') ? '0' : 'init';
    });
    if (MW.mark) MW.mark('新增差分');
    lines.push(head.map((h) => row[h]).join('\t'));
    commitChars(lines);
    return sub;
  }
  function deleteCharOrDiff(name, subtype, wholeChar) {
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const ni = Math.max(0, head.indexOf('Name'));
    const si = Math.max(0, head.indexOf('Subtype'));
    const keep = lines.filter((l, i) => {
      if (i === 0) return true;
      const c = l.split('\t');
      if (wholeChar) return (c[ni] || '') !== name;
      return !((c[ni] || '') === name && (c[si] || 'default') === (subtype || 'default'));
    });
    if (keep.length === lines.length) return false;
    if (MW.mark) MW.mark('删除角色');
    commitChars(keep);
    const p = MW.S.doc.portraits || {};
    if (wholeChar) delete p[name];
    else if (p[name]) delete p[name][subtype || 'default'];
    return true;
  }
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
      ${S.tabs.map((x) => `<div class="en-tab ${x.id === S.active ? 'active' : ''}" data-tab="${esc(x.id)}">
        <span>${esc(tabTitle(x))}</span>
        <button class="x" data-close="${esc(x.id)}" title="关闭">${icon('close')}</button>
      </div>`).join('')}
      <button class="en-tab-new" data-act="newTab" title="新开媒体页签">${icon('plus')}</button>
    </div>`;

    if (!t) return `<section class="en-center full">${bar}<div class="en-empty">从左侧媒体库打开一个页签</div></section>`;
    if (t.kind === 'script') return `<section class="en-center full">${bar}${scriptBody(t)}</section>`;
    if (t.kind === 'char') return `<section class="en-center">${bar}${charBody(t)}</section>`;
    return `<section class="en-center">${bar}${mediaBody(t)}</section>`;
  }

  function toolbarHTML(t, count, placeholder) {
    return `<div class="en-toolbar">
      <label class="en-check" title="名字里带“异常/失效/缺失/error/broken”的材料默认也能看到"><input type="checkbox" id="enNormal" ${S.normalOnly ? 'checked' : ''}><span>隐藏异常名</span></label>
      <div class="en-search">
        <input id="enSearch" placeholder="${esc(placeholder || '搜索材料名…')}" value="${esc(S.q)}">
        <button data-act="search">搜索</button>
      </div>
      <label class="en-check" title="按正则表达式搜索"><input type="checkbox" id="enRegex" ${S.qRegex ? 'checked' : ''}><span>正则</span></label>
      <button data-act="searchClear" title="清空搜索与筛选">清除</button>
      <select class="en-filter" id="enFilter" title="按名称首段筛选">
        <option value="">(无)</option>
        ${filterOptions(t).map((o) => `<option value="${esc(o)}" ${S.filter === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}
      </select>
      <span class="en-count">${count}</span>
    </div>`;
  }
  function filterOptions(t) {
    if (t.kind === 'char') return [];
    const list = mediaOf(t);
    const names = new Set();
    list.forEach((m) => {
      const base = String(m.name).split('_')[0];
      if (base) names.add(base);
    });
    return Array.from(names).slice(0, 40);
  }

  function mediaOf(t) {
    const ed = EDITORS.find((e) => e.key === t.type) || { types: [] };
    let list = S.media.filter((m) => ed.types.indexOf(m.type) >= 0);
    const q = (S.q || '').trim();
    if (q) {
      if (S.qRegex) {
        try { const re = new RegExp(q); list = list.filter((m) => re.test(String(m.name))); }
        catch (e) { list = []; MW.toast && MW.toast('正则表达式无效'); }
      } else list = list.filter((m) => String(m.name).indexOf(q) >= 0);
    }
    if (S.filter) list = list.filter((m) => String(m.name).split('_')[0] === S.filter);
    if (S.normalOnly) list = list.filter((m) => !/异常|失效|缺失|error|broken/i.test(m.name));
    return list;
  }

  function mediaBody(t) {
    const list = mediaOf(t);
    const ed = EDITORS.find((e) => e.key === t.type) || { label: t.type };
    return `${toolbarHTML(t, list.length, '搜索' + ed.label + '名…')}
      <div class="en-grid-wrap">
        <div class="en-grid">
          ${list.length ? list.map((m, i) => cardHTML(m, i, t)).join('') : `<div class="en-empty">这个分类下没有材料</div>`}
        </div>
      </div>`;
  }

  // 以角色名 + 差分名标识卡片，避免排序后套用到另一行。
  let pickedDiffs = new Set(), diffAnchor = '', pickDoc = null, pickTable = '';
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
  function newEpisode(){
    const owner=MW.S.doc,src=MW.S.source;
    MW.Dialogs.open({title:'新增剧本',sub:'沿用当前角色和媒体，另起一集。不会自动改写原工程。',body:'<label>剧集名<input class="input" id="episodeName" maxlength="80" placeholder="例如：第二集 · 归途"></label>',footer:'<button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="episodeCreate">新建工作稿</button>',mount(box){
      const input=box.querySelector('#episodeName');input.focus();const create=box.querySelector('#episodeCreate');
      input.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')create.click();};
      create.onclick=async()=>{
        const ep=input.value.trim();if(!ep||MW.S.episodes?.includes(ep)||ep===src?.episode||/[\r\n\t]/.test(ep))return MW.toast('请使用未占用的剧集名','warn');
        if(owner!==MW.S.doc||!await MW.confirmReplace())return;
        const doc=structuredClone(owner);doc.rgl='#s '+ep+'\n';doc.overrides.lines={};if(!src?.path)doc.meta.name=ep;
        create.disabled=true;
        try{const r=await MW.replaceProject(()=>({doc,episode:ep,sourcePath:src?.path,episodes:[...(MW.S.episodes||[]),ep]}),{dirty:true,source:!!src?.path});if(!r)return;
          if(src?.path)MW.S.source.draft=true;
          MW.Dialogs.close();if(src?.path)activateScript(ep);else openTab({id:'script-current',kind:'script',ep:''});render();
          MW.toast(src?.path?'工作稿已建立。导出回声工程并确认后才会写入新集。':'已建立独立工作稿，请保存副本');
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
        <div class="en-grid">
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
    const eye = a.eyepath && a.eyepath !== 'None' && !MW.isBuiltinMedia?.(a.eyepath) ? a.eyepath : '';
    const mouth = a.mouthpath && a.mouthpath !== 'None' && !MW.isBuiltinMedia?.(a.mouthpath) ? a.mouthpath : '';
    if (!eye && !mouth) return baseImg;
    return `<div class="en-sprite-stack">${baseImg}${eye ? MW.imgAttrs(eye, 'overlay', 'draggable="false"') : ''}${mouth ? MW.imgAttrs(mouth, 'overlay', 'draggable="false"') : ''}</div>`;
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
      body = `<div class="card-text-preview" style="color:${rgbaOf(m.args.color, 'var(--fg-1)')}">测试文本 Aa 123</div>`;
    } else if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(m.type)) {
      body = `<div class="card-bubble-preview">测试气泡</div>`;
    } else if (m.type === 'PosGrid') {
      body = `<div class="card-grid-preview"></div>`;
    } else if (m.type === 'BezierCurve') {
      body = `<div class="card-curve-preview"><svg viewBox="0 0 100 60"><path class="en-card-curve-path" d="M8 52 C 25 5, 70 5, 92 44" fill="none" stroke-width="2"/></svg></div>`;
    } else if (m.type === 'BGM' || m.type === 'Audio') {
      body = `<div class="card-audio-preview">${icon(m.type === 'BGM' ? 'music' : 'volume')}<span>${esc(m.type)}</span></div>`;
    } else {
      body = `<div class="ph">${icon(meta.icon)}</div>`;
    }
    return `<button class="en-card ${sel}" data-card="${i}">
      <div class="head en-card-head"><span class="en-card-kind" style="--kind:${meta.color}"></span><span class="en-card-title">${esc(m.name)}</span></div>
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
    return `<button class="en-card en-diff-card ${sel}" data-diffcard="${i}" aria-pressed="${selected}" title="Ctrl 加选 · Shift 连选 · Ctrl+A 全选本角色 · 总表可跨角色批改">${selected?'<span class="diff-tick">✓</span>':''}
      <div class="head en-card-head en-diff-head"><span class="en-card-title">${esc(name)}.${esc(diff)}</span></div>
      <div class="en-diff-body">
        <div class="en-diff-thumb">${composite || (p ? MW.imgAttrs(p, '', 'loading="lazy" onerror="this.style.display=\'none\'"') : `<div class="ph">${icon('user')}</div>`)}</div>
        <div class="en-diff-info">
          <div class="en-diff-row"><span class="en-diff-k">立绘:</span><span class="en-diff-v" title="${esc(anim)}">${esc(anim)}</span></div>
          <div class="en-diff-row"><span class="en-diff-k">气泡:</span><span class="en-diff-v" title="${esc(bubble)}">${esc(bubble)}</span></div>
          <div class="en-diff-row"><span class="en-diff-k">语音:</span><span class="en-diff-v" title="${esc(voiceShown)}">${esc(voiceShown)}</span></div>
        </div>
      </div>
    </button>`;
  }

  /* ---------------- 右：画布 + 属性 ---------------- */
  function rightHTML(t) {
    if (t && t.kind === 'script') return '';
    return `<aside class="en-right">
      ${canvasHTML(t)}
      <div class="en-props" id="enProps">${propsHTML(t)}</div>
    </aside>`;
  }

  function canvasTarget() {
    // 官方固定预览（Ctrl+E / Ctrl+Q）优先于当前选中
    if (S.fixed) return S.media.find((m) => m.name === S.fixed) || S.sel;
    // 画布要显示的对象：选中的材料 / 选中的差分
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
  const vec = (v) => Array.isArray(v) && v.length >= 2 ? [Number(v[0]) || 0, Number(v[1]) || 0] : null;
  function ipwDots(obj) {
    if (!obj) return [];
    const a = obj.args || {};
    const ty = obj.type;
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    const out = [];
    const pos = vec(a.pos) || [0, 0];
    const add = (p) => [p[0] + pos[0], p[1] + pos[1]];
    const hasFrame = ['Animation', 'Sprite', 'Background', 'Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty);
    if (hasFrame) {
      let sc = Number(a.scale) || 1;
      let iw = 200, ih = 112;
      const frameSrc = String(a.filepath || a.image || '').trim();
      const echoStageSized = ['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow', 'Background'].includes(ty)
        && (!frameSrc || MW.isBuiltinMedia?.(frameSrc) || /^bg:/i.test(frameSrc));
      if (echoStageSized) {
        // 回声内置透明底/纯色 Bubble、Background：media = Surface(投影尺寸)，scale 固定 1。
        iw = W; ih = H; sc = 1;
      } else if (!frameSrc || MW.isBuiltinMedia?.(frameSrc)) {
        // 回声 Animation(filepath=None/'empty') load_emtpy()：空图 Surface(0,0)，scale 固定 1。
        iw = 0; ih = 0; sc = 1;
      } else if (frameSrc && !MW.isBuiltinMedia?.(frameSrc)) {
        // 对齐回声 get_pos()：绿点终点 = pos + 实际缩放后的媒体像素尺寸（原图尺寸 × scale）。
        const rec = MW.Stage?.compositeTools?.getImage?.(frameSrc);
        if (rec?.img?.naturalWidth) { iw = rec.img.naturalWidth; ih = rec.img.naturalHeight; }
        else if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow', 'Background'].includes(ty)) { iw = 0; ih = 0; }
      }
      out.push({ id: 'g0', color: 'green', p1: pos, p2: [pos[0] + iw * sc, pos[1] + ih * sc], fields: ['pos', 'scale'], mode: 'posScale', base: pos.slice(), baseScale: sc });
    }
    // 官方 red 只属于 ChatWindow 的 am_left / am_right 竖线
    if (ty === 'ChatWindow') {
      const y = pos[1] + 56;
      out.push({ id: 'r0', color: 'red', p1: [Number(a.am_left) || 0, y], fields: ['am_left'], mode: 'xField' });
      out.push({ id: 'r1', color: 'red', p1: [Number(a.am_right) || 1920, y], fields: ['am_right'], mode: 'xField' });
    }
    const textish = ['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty);
    if (textish) {
      const mt = vec(a.mt_pos), me = vec(a.mt_end);
      if (mt) out.push({
        id: 'b0', color: 'blue', p1: add(mt), p2: me ? add(me) : [add(mt)[0] + 160, add(mt)[1] + 32],
        fields: me ? ['mt_pos', 'mt_end'] : ['mt_pos'], mode: me ? 'pair' : 'point', noP2: true, offset: pos,
      });
      if (ty === 'Bubble' || ty === 'Balloon' || ty === 'ChatWindow') {
        const hts = ty === 'Balloon' ? (Array.isArray(a.ht_pos) ? a.ht_pos : [a.ht_pos]) : [a.ht_pos];
        hts.forEach((h, i) => {
          const hp = vec(h);
          if (hp) out.push({ id: 'b' + (i + 1), color: 'blue', p1: add(hp), p2: add(hp), fields: [ty === 'Balloon' ? `ht_pos[${i}]` : 'ht_pos'], mode: 'point', noP2: true, offset: pos, listIndex: ty === 'Balloon' ? i : -1 });
        });
      }
    }
    if (ty === 'ChatWindow') {
      const sp = vec(a.sub_pos), se = vec(a.sub_end);
      if (sp || se) out.push({ id: 'p0', color: 'purple', p1: add(sp || [0, 0]), p2: add(se || [sp[0] + 200, sp[1] + 120]), fields: ['sub_pos', 'sub_end'], mode: 'pair', offset: pos });
    }
    if (ty === 'DynamicBubble') {
      const mt = vec(a.mt_pos), me = vec(a.mt_end);
      if (mt || me) out.push({ id: 'm0', color: 'magenta', p1: add(mt || [0, 0]), p2: add(me || [mt[0] + 320, mt[1] + 80]), fields: ['mt_pos', 'mt_end'], mode: 'pair', offset: pos, cross: true });
    }
    if (ty === 'PosGrid') {
      if (vec(a.pos)) out.push({ id: 'o0', color: 'orange', p1: vec(a.pos), fields: ['pos'], mode: 'point' });
      if (vec(a.end)) out.push({ id: 'o1', color: 'orange', p1: vec(a.end), fields: ['end'], mode: 'point' });
    } else if (ty === 'FreePos') {
      if (vec(a.pos)) out.push({ id: 'o0', color: 'orange', p1: vec(a.pos), fields: ['pos'], mode: 'point' });
    }
    // 官方 BezierCurve：anchor / control_left / control_right 都是列表；控制点是相对锚点的向量
    if (ty === 'BezierCurve') {
      const anchors = Array.isArray(a.anchor) ? a.anchor : [];
      anchors.forEach((anv, i) => {
        const an = vec(anv);
        if (!an) return;
        out.push({ id: 'a' + i, color: 'anchor', p1: an, fields: ['anchor[' + i + ']'], mode: 'listPoint', listKey: 'anchor', listIndex: i });
        ['left', 'right'].forEach((side) => {
          const arr = Array.isArray(a['control_' + side]) ? a['control_' + side] : [];
          const c = vec(arr[i]);
          if (c) out.push({
            id: 'c' + side[0] + i, color: 'control', p1: [an[0] + c[0], an[1] + c[1]], p2: an,
            fields: ['control_' + side + '[' + i + ']'], mode: 'control', anchor: an,
            listKey: 'control_' + side, listIndex: i,
          });
        });
      });
    }
    return out;
  }
  function ipwHTML(obj) {
    const dots = ipwDots(obj);
    if (!dots.length) return '';
    const line = (d) => {
      if (d.mode === 'point' || d.mode === 'xField' || !d.p2) return '';
      const [x1, y1] = d.p1, [x2, y2] = d.p2;
      const len = Math.hypot(x2 - x1, y2 - y1);
      const ang = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
      return `<i class="ipw-line" data-ipw-line="${d.id}" style="left:${x1}px;top:${y1}px;width:${len}px;transform:rotate(${ang}deg);background:${IPW_COLORS[d.color]}"></i>`;
    };
    const pt = (d, which, p) => `<i class="ipw-dot ${d.color} ${which}" data-ipw="${d.id}" data-p="${which}" title="${IPW_HELP[d.color]} · ${which === 'p1' ? '起点' : '终点'}" style="left:${p[0]}px;top:${p[1]}px;--dot:${IPW_COLORS[d.color]}"></i>`;
    return `<div class="ipw-layer" id="ipwLayer">${dots.map(line).join('')}${dots.map((d) => pt(d, 'p1', d.p1) + (!d.noP2 && d.mode !== 'point' && d.mode !== 'xField' && d.mode !== 'control' && d.p2 ? pt(d, 'p2', d.p2) : '')).join('')}</div>`;
  }
  function ipwPatch(d, which, p1, p2, obj) {
    const off = d.offset || [0, 0];
    const rel = (p) => [Math.round(p[0] - off[0]), Math.round(p[1] - off[1])];
    if (d.mode === 'posScale') {
      const patch = {};
      if (which === 'p1') patch.pos = p1;
      else {
        const oldLen = Math.hypot(d.p2[0] - d.p1[0], d.p2[1] - d.p1[1]) || 1;
        const newLen = Math.hypot(p1[0] - d.p1[0], p1[1] - d.p1[1]);
        patch.scale = Math.max(0.05, Math.round((d.baseScale * newLen / oldLen) * 100) / 100);
      }
      return patch;
    }
    if (d.mode === 'xField') return { [d.fields[0]]: Math.round(p1[0]) };
    if (d.mode === 'listPoint' || d.mode === 'control') {
      const src = obj && obj.args ? obj.args : {};
      const arr = Array.isArray(src[d.listKey]) ? src[d.listKey].slice() : [];
      while (arr.length <= d.listIndex) arr.push([0, 0]);
      arr[d.listIndex] = d.mode === 'control'
        ? [Math.round(p1[0] - d.anchor[0]), Math.round(p1[1] - d.anchor[1])]
        : rel(p1);
      return { [d.listKey]: arr };
    }
    if (d.listIndex >= 0) {
      // Balloon 的 ht_pos 列表
      const src = obj && obj.args ? obj.args : {};
      const arr = Array.isArray(src.ht_pos) ? src.ht_pos.slice() : [];
      while (arr.length <= d.listIndex) arr.push([0, 0]);
      arr[d.listIndex] = rel(p1);
      return { ht_pos: arr };
    }
    if (d.mode === 'pair') {
      const patch = {};
      if (which === 'p1') patch[d.fields[0]] = rel(p1);
      else if (d.fields[1]) patch[d.fields[1]] = rel(p2);
      return patch;
    }
    return { [d.fields[0]]: rel(p1) };
  }
  function ipwRefine(deltaKeys) {
    const sel = S.ipwSel;
    if (!sel) return false;
    const obj = canvasTarget();
    if (!obj) return false;
    const d = ipwDots(obj).find((x) => x.id === sel.id);
    if (!d) return false;
    const cur = sel.which === 'p1' ? d.p1 : (d.p2 || d.p1);
    const np = [cur[0] + deltaKeys[0], cur[1] + deltaKeys[1]];
    const patch = ipwPatch(d, sel.which, sel.which === 'p1' ? np : d.p1, sel.which === 'p2' ? np : (d.p2 || np), obj);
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
  // 摸工坊旧原生工程气泡（带 size/shape/fill/name_plate 等原生参数）仍按原生框示意，不按回声透明底处理。
  const NATIVE_BUBBLE_KEYS = ['size', 'width', 'height', 'shape', 'tail', 'tail_side', 'fill', 'name_plate', 'caption', 'font_size', 'fontsize', 'line_limit'];
  function isNativeBubble(a) {
    const args = a || {};
    return NATIVE_BUBBLE_KEYS.some((k) => Object.prototype.hasOwnProperty.call(args, k));
  }
  function mediaRefObj(v) {
    if (typeof v !== 'string') return null;
    const n = v.trim().replace(/^\$/, '');
    if (!n || n === 'None') return null;
    return S.media.find((x) => x.name === n) || null;
  }
  function mediaRefArgs(v) {
    const m = mediaRefObj(v);
    return m ? (m.args || {}) : null;
  }
  function bubbleTextCSS(color, fs, ld, align, valign, rotate) {
    const just = valign === 'center' ? 'center' : valign === 'bottom' ? 'flex-end' : 'flex-start';
    return `color:${color};font-size:${fs}px;line-height:${fs * ld}px;text-align:${align};justify-content:${just};transform:rotate(${rotate || 0}deg)`;
  }
  /* 回声 Bubble.preview / test_maintext / test_header：透明底或整图底上叠测试文本 */
  function bubbleTestTextHTML(obj) {
    const a = obj.args || {};
    let out = '';
    const unit = Array.from('测试文本'); // Echo MediaObj.test_str
    const mainObj = mediaRefObj(a.Main_Text);
    if (mainObj) {
      const main = mainObj.args || {};
      const fs = Math.max(8, Number(main.fontsize != null ? main.fontsize : main.font_size) || 40);
      const ll = Math.max(1, Number(main.line_limit) || 20);
      const ld = Number(a.line_distance) > 0 ? Number(a.line_distance) : 1.5;
      const est = Math.max(1, Number(a.line_num_est) || 4);
      const mt = vec(a.mt_pos) || [0, 0];
      // Echo test_maintext(lines = line_num_est - 1)，lines <= 0 时取 1。
      const rawLines = Math.floor(est) - 1;
      const lines = Math.max(1, rawLines);
      let body = '';
      for (let k = 0; k < lines; k++) {
        let s;
        if (mainObj.type === 'HPLabel') {
          s = `${k + 5}/${lines + 5}`;
        } else {
          const cnt = Math.max(1, Math.floor(ll * (lines - k) / lines));
          s = '';
          for (let i = 0; i < cnt; i++) s += unit[i % unit.length];
        }
        body += `<div>${esc(s)}</div>`;
      }
      const boxH = fs * ld * est;
      out += `<div class="cv-bubble-text" style="left:${mt[0]}px;top:${mt[1]}px;width:${fs * ll}px;height:${boxH}px;${bubbleTextCSS(rgbaOf(main.color, 'rgba(0,0,0,1)'), fs, ld, a.align || 'left', a.vertical_align || 'top', Number(a.mt_rotate) || 0)}">${body}</div>`;
    }
    const headRefs = Array.isArray(a.Header_Text) ? a.Header_Text : [a.Header_Text];
    const htList = Array.isArray(a.ht_pos) && Array.isArray(a.ht_pos[0]) ? a.ht_pos : null;
    const htRotList = Array.isArray(a.ht_rotate) ? a.ht_rotate : null;
    headRefs.forEach((ref, i) => {
      const headObj = mediaRefObj(ref);
      if (!headObj) return;
      const head = headObj.args || {};
      const fs = Math.max(8, Number(head.fontsize != null ? head.fontsize : head.font_size) || 40);
      const ll = Math.max(1, Number(head.line_limit) || 20);
      const hp = (htList ? vec(htList[i]) : vec(a.ht_pos)) || [0, 0];
      let htxt;
      if (headObj.type === 'HPLabel') htxt = '5/10';
      else {
        for (let k = 0; k < ll; k++) htxt = (htxt || '') + unit[k % unit.length];
      }
      const ha = Array.isArray(a.head_align) ? (a.head_align[i] || 'left') : (a.head_align || 'left');
      const hr = htRotList ? (Number(htRotList[i]) || 0) : (i === 0 ? Number(a.ht_rotate) || 0 : 0);
      out += `<div class="cv-bubble-text" style="left:${hp[0]}px;top:${hp[1]}px;width:${fs * ll}px;height:${fs * 1.5}px;${bubbleTextCSS(rgbaOf(head.color, 'rgba(0,0,0,1)'), fs, 1.5, ha, 'top', hr)}"><div>${esc(htxt)}</div></div>`;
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
    const path = displayImage(source, !S.fixed && S.selDiff);
    if ((ty === 'Animation' || ty === 'Sprite') && (/^char:/.test(source) || /^(liu|cui)-[a-z]+$/.test(path) || isImagePath(path))) {
      // 回声 Animation/Sprite：media = 原图像素 × scale，左上角贴在 pos，不能强加 1000px 高度。
      // 兼容摸工坊旧原生媒体：显式 height + anchor='bottom' 时保留 height 属性与底部锚点。
      const extra = a.height != null
        ? `height="${Math.max(1, Number(a.height) || 1000)}" draggable="false"`
        : 'draggable="false"';
      if (/^char:/.test(source) || /^(liu|cui)-[a-z]+$/.test(path) || isImagePath(path)) return spriteCompositeHTML(obj, source, extra, !S.fixed && S.selDiff);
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
      const edge = ty === 'StrokeText' ? `-webkit-text-stroke:${Math.max(1, Number(a.edge_width) || 1)}px ${rgbaOf(a.edge_color, '#fff')};` : '';
      // 用工程里填的 fontfile（与舞台绘制同一套 FontFace 加载）而非系统 --font-ui，
      // 保证媒体检查器预览字形与预览播放一致；字体就绪后由 asset-loaded 重绘。
      const family = MW.Stage?.fontFamily?.(a.fontfile) || '';
      return `<div class="cv-demo-text" style="font-size:${size}px;color:${color};${family ? 'font-family:' + family + ';' : ''}${edge}">${esc(txt)}</div>`;
    }
    if (['Bubble', 'Balloon', 'DynamicBubble'].includes(ty)) {
      if (hasImg) {
        // 回声 Bubble.load_image 只缩放底图，mt_pos/ht_pos 与字号保持绝对像素（不随 scale 缩放）。
        const sc = Math.max(0.001, Number(a.scale) || 1);
        return `<div class="cv-bubble-preview" style="width:0;height:0">${MW.imgAttrs(path, '', `draggable="false" style="position:absolute;left:0;top:0;transform:scale(${sc});transform-origin:0 0"`)}${bubbleTestTextHTML(obj)}</div>`;
      }
      // 旧原生工程无图气泡：保留摸工坊原生示意框。
      if (isNativeBubble(a)) return `<div class="cv-demo-bubble">测试气泡文本<br>Test Bubble</div>`;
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
  function canvasHTML() {
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    const obj = canvasTarget();
    const t = activeTab();
    const pos = obj && Array.isArray(obj.args.pos) ? obj.args.pos : [0, 0];
    const scale = obj && obj.args.scale != null ? Number(obj.args.scale) : 1;
    const isText = obj && ['Text', 'RichText', 'StrokeText', 'HPLabel'].includes(obj.type);
    const isAbs = obj && ['Pos', 'FreePos', 'PosGrid', 'BezierCurve'].includes(obj.type);
    const srcLow = String(obj?.args?.filepath || obj?.args?.image || '').trim().toLowerCase();
    const isEchoEmptyBg = obj?.type === 'Background' && (!srcLow || ECHO_EMPTY_KEYS.has(srcLow) || !!ECHO_BG_SOLID[srcLow]);
    // 回声 Background(empty/黑色/白色等) 固定 1920×1080、scale=1；普通背景按 pos/scale 排布。
    const left = isText ? W / 2 : isAbs ? 0 : isEchoEmptyBg ? (Array.isArray(pos) ? pos[0] : 0) : pos[0];
    const top = isText ? H / 2 : isAbs ? 0 : isEchoEmptyBg ? (Array.isArray(pos) ? pos[1] : 0) : pos[1];
    const tf = isText ? 'translate(-50%,-50%) scale(' + scale + ')' : isAbs ? 'none' : `scale(${isEchoEmptyBg ? 1 : scale})`;
    const anchor = obj?.type === 'Animation' && obj.args.anchor === 'bottom' ? ' translate(-50%,-100%)' : '';
    // 回声透明底气泡：媒体尺寸就是舞台 1920×1080，scale 固定 1。
    const isEchoEmptyBubble = obj && ['Bubble', 'Balloon', 'DynamicBubble'].includes(obj.type) && !isNativeBubble(obj.args) && !isImagePath(displayImage(obj.args.filepath || obj.args.image || '', !S.fixed && S.selDiff)) && !/^bg:/.test(String(obj.args.filepath || ''));
    const isEchoBubbleImg = obj && ['Bubble', 'Balloon', 'DynamicBubble'].includes(obj.type) && !isNativeBubble(obj.args) && isImagePath(displayImage(obj.args.filepath || obj.args.image || '', !S.fixed && S.selDiff));
    // 气泡预览：只缩放底图；文本覆盖层保持舞台像素坐标（与回声 Bubble.display 一致）
    const bubbleBlankTf = (isEchoEmptyBubble || isEchoBubbleImg) ? 'none' : tf;
    const box = obj ? `<div class="cv-obj ${isText ? 'textish' : ''} ${isEchoEmptyBubble ? 'bubble-empty' : ''}" style="left:${left}px;top:${top}px;transform:${bubbleBlankTf}${anchor}">
        ${previewContent(obj)}
        ${isAbs ? '' : '<i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i>'}
      </div>` : '';
    // 角色页：官方 CTBPreviewCanvas 会叠一层默认气泡
    let bubbleBox = '';
    if (t && t.kind === 'char' && S.selDiff) {
      const row = charsRows().find((r) => r.Name === t.name && (r.Subtype || 'default') === S.selDiff.diff);
      const bm = row && row.Bubble !== 'NA' ? S.media.find((m) => m.name === row.Bubble) : null;
      if (bm) {
        const bp = Array.isArray(bm.args.pos) ? bm.args.pos : [0, 0];
        const bs = bm.args.scale != null ? Number(bm.args.scale) : 1;
        bubbleBox = `<div class="cv-obj en-char-bubble" style="left:${bp[0]}px;top:${bp[1]}px;transform:scale(${bs})">
          ${previewContent(bm)}<i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i></div>`;
      }
    }
    return `<div class="en-canvas ${S.pickPos ? 'picking' : ''} ${S.canvasFull ? 'full' : ''}" id="enCanvas">
      <div class="cv-viewport" id="cvViewport">
        <div class="cv-inner" id="cvInner" style="width:${W}px;height:${H}px">
          <div class="cv-grid"></div>
          ${bubbleBox}
          ${box}
          ${ipwHTML(obj)}
        </div>
        ${obj ? '' : `<div class="cv-empty">选一个材料后在此预览</div>`}
      </div>
      <div class="cv-hint">${obj ? (S.pickPos ? '在画布上点一下设置位置（Esc 取消）' : `${S.fixed ? '已固定预览 · Ctrl+Q 解除' : '拖彩色点调位置 · Ctrl+E 固定预览'} · Tab 全屏${S.canvasFull ? '（再按退出）' : ''}`) : '1920×1080 舞台'}</div>
      <div class="cv-zoom">${W}×${H}${obj ? ` · ${Math.round(scale * 100)}%` : ''}</div>
      ${obj && ipwDots(obj).length ? `<div class="ipw-legend">${ipwDots(obj).filter((d, i, arr) => arr.findIndex((x) => x.color === d.color) === i).map((d) => `<span><i style="background:${IPW_COLORS[d.color]}"></i>${IPW_HELP[d.color]}</span>`).join('')}</div>` : ''}
    </div>`;
  }

  /* ===== 官方字段控件（GUI_ElementEdit：数值/下拉/色块/文件/复选） ===== */
  const LABEL_COLORS = ['Violet', 'Iris', 'Caribbean', 'Lavender', 'Cerulean', 'Forest', 'Rose', 'Mango', 'Purple', 'Blue', 'Teal', 'Magenta', 'Tan', 'Green', 'Brown', 'Yellow'];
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
  function pathRow(label, key, value) {
    return row(label, value ? String(value) : '（无）', [btn('选择', `pickFile:${key}`)]);
  }
  function colorRow(label, key, value) {
    return row(label, fmtColor(value), [btn('选择', `pickRGBA:${key}`)]);
  }
  function posRow(label, key, value) {
    return row(label, fmtPos(value), [btn('选择', `pickPos:${key}`)]);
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
      selectRow('标色', 'label_color', a.label_color || 'Lavender', LABEL_COLORS),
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
      if (ty === 'StrokeText') {
        groups.push(group('描边', [
          colorRow('描边颜色', 'edge_color', a.edge_color),
          numRow('描边宽度', a.edge_width, 'edge_width', 1),
          selectRow('投影方向', 'projection', a.projection || 'C', ['C', 'E', 'W', 'N', 'S', 'NE', 'NW', 'SE', 'SW']),
        ]));
      }
      if (ty === 'RichText') {
        groups.push(group('富文本图标', [
          numRow('图标缩放', a.scale, 'scale', 0.1),
          listRow('图标键', 'sub_key', a.sub_key),
          listRow('图标文件', 'sub_icon', a.sub_icon),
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
      groups.push(group('精灵', [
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
    return `${group('角色', [
      row('角色名', name, [btn('重命名', 'renameChar')]),
      row('差分', d, [btn('重命名', 'renameDiff'), btn('切换', 'pickDiff')]),
      row('差分总数', String(diffsOf(name).length), []),
    ])}
    ${group('角色表字段', [
      selectRow('立绘 Animation', 'Animation', r.Animation || 'NA', animOptions, 'charmedia'),
      selectRow('气泡 Bubble', 'Bubble', currentBubble, bubbleOptions, 'charmedia'),
      row('语音 Voice', r.Voice || 'NA', [btn('选择', 'voice')]),
      numRow('语速 SpeechRate', Number(r.SpeechRate || 0), 'SpeechRate', 10),
      numRow('语调 PitchRate', Number(r.PitchRate || 0), 'PitchRate', 10),
      ...custom.map((c) => row(c, r[c] == null ? '' : r[c], [btn('输入', `charcol:${c}`)])),
    ])}
    ${group('立绘预览', [
      row('图片路径', p || '（未映射）', [btn('选择', 'browseDiff')]),
      row('对应材料', m ? m.name : '（无）', [btn('选择', 'pickDiffMedia')]),
      m ? row('位置', fmtPos(m.args.pos), [btn('选择', 'pickPos')]) : '',
      m ? numRow('缩放', m.args.scale, 'scale', 0.01) : '',
    ])}`;
  }

  function group(title, rows) {
    const folded = !!S.groupFold[title];
    return `<div class="en-group${folded ? ' folded' : ''}"><button type="button" class="en-group-head" data-gfold="${esc(title)}" aria-expanded="${!folded}">${esc(title)}</button>${folded ? '' : rows.filter(Boolean).join('')}</div>`;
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
    if (t.kind === 'char') {
      return `<footer class="en-actions">
        <button data-act="applyDiff" class="primary">${icon('user')}插入该差分</button>
        <button data-act="copyDiff">${icon('copy')}复制语法</button>
        <span class="sp"></span>
        <button data-act="newDiff">${icon('plus')}新增差分</button>
        <button data-act="delDiff">删除差分</button>
        <button data-act="delChar">删除角色</button>
        <span class="status">${esc(t.name)} · ${esc(S.selDiff ? S.selDiff.diff : '未选差分')}</span>
      </footer>`;
    }
    // 官方 NewElementCommand：底部是按本页可新建的类型（左键新增，右键从文件批量新增）
    const list = NEW_BUTTONS[t.type] || [];
    return `<footer class="en-actions en-newbar">
      ${t.type!=='Pos'&&list.length?`<button data-batch-media="${list[0].t}" title="批量新增${esc(list[0].n)}。右键其他类型可切换。">多选导入</button>`:'<span class="en-newlabel">新增</span>'}
      ${list.map((v) => `<button class="variant" data-newmedia="${v.t}" data-name="${esc(v.n)}"
        title="左键选择本机文件导入；右键从文件批量新增">${icon((TYPE_META[v.t] || {}).icon || 'plus')}${esc(v.n)}</button>`).join('')}
      <span class="sp"></span>
      ${S.sel ? `<button data-act="deleteMedia" title="删除选中材料（Delete）">删除</button>
      <button data-act="dupMedia" title="复制一份选中材料">副本</button>` : ''}
      <span class="status">${S.sel ? '已选：' + esc(S.sel.name) : '未选材料'}</span>
    </footer>`;
  }

  /* ---------------- 剧本编辑器 ---------------- */
  /** 当前剧本页签的总页数（与 scriptBody 的分页口径一致） */
  function scriptPageCount(t) {
    const liveEp = (MW.S.source && MW.S.source.episode) || '';
    const isLive = !t || !t.ep || t.ep === liveEp;
    const text = isLive ? String((MW.S.doc && MW.S.doc.rgl) || '') : String((t && t.rgl) || '');
    return Math.max(1, Math.ceil(text.split('\n').length / PAGE));
  }
  function scriptBody(t) {
    const liveEp = (MW.S.source && MW.S.source.episode) || '';
    const isLive = !t.ep || t.ep === liveEp;
    const text = isLive ? String((MW.S.doc && MW.S.doc.rgl) || '') : String(t.rgl || '');
    const all = text.split('\n');
    const total = all.length;
    const pages = Math.max(1, Math.ceil(total / PAGE));
    const page = Math.min(S.page, pages - 1);
    const from = page * PAGE, to = Math.min(total, from + PAGE);
    const rows = [];
    if (S.scriptQ) {
      const q = S.scriptQ.toLowerCase();
      all.forEach((l, i) => { if (l && l.toLowerCase().indexOf(q) >= 0) rows.push(lineHTML(l, i + 1)); });
    } else {
      for (let i = from; i < to; i++) rows.push(lineHTML(all[i], i + 1));
    }
    return `
      ${isLive ? '' : `<div class="en-readonly">此页签是非当前集（只读快照）· <button data-open="script-${esc(t.ep)}">切回这一集</button></div>`}
      <div class="en-code-wrap">
        <div class="en-code-scroll" id="enCodeScroll">
          ${S.scriptQ && !rows.length ? '<div class="en-empty">没有匹配的行</div>' : rows.join('')}
        </div>
        <div class="en-code-rail">
          <button data-act="save" title="保存">${icon('save')}</button>
          <button data-act="undo" title="撤销">${icon('undo')}</button>
          <button data-act="redo" title="重做">${icon('redo')}</button>
          <button data-act="find" title="查找">${icon('search')}</button>
          <button data-act="insertSay" title="插入台词">${icon('bubble')}</button>
          <button data-act="insertBg" title="插入背景">${icon('image')}</button>
          <button data-act="insertSfx" title="插入声音">${icon('volume')}</button>
          <button data-act="insertWait" title="插入等待">${icon('clock')}</button>
          <button data-act="insertChapter" title="插入章节">${icon('book')}</button>
          <button data-act="delLine" title="删除当前行">${icon('trash')}</button>
          <button data-act="dupLine" title="复制当前行">${icon('copy')}</button>
          <button data-act="pro" title="在专业模式打开">${icon('settings')}</button>
        </div>
      </div>
      ${pages > 1 && !S.scriptQ ? `<div class="en-pager">
        <button data-act="pgPrev" ${page === 0 ? 'disabled' : ''}>${icon('chevron-left')}上一页</button>
        <span>${from + 1} – ${to} / ${total}</span>
        <button data-act="pgNext" ${page >= pages - 1 ? 'disabled' : ''}>下一页${icon('chevron-right')}</button>
      </div>` : ''}
      <div class="en-codebar">
        <div class="en-search"><input id="enSearch" placeholder="在剧本里查找…" value="${esc(S.scriptQ)}">
          <button data-act="searchScript">查找</button></div>
        <span class="en-codeline">${S.lineSel ? `第 ${S.lineSel} 行` : `共 ${total} 行`}</span>
      </div>`;
  }

  function lineHTML(text, n) {
    const raw = text == null ? '' : text;
    const kind = lineKind(raw);
    const sel = S.lineSel === n ? 'sel' : '';
    let body = esc(raw);
    if (kind === 'say') {
      const m = raw.match(/^(\s*)(\[[^\]]+\]):(.*)$/);
      if (m) body = `${m[1]}<span class="who">${esc(m[2])}</span>:${esc(m[3])}`;
    } else if (kind === 'cmd') {
      const m = raw.match(/^(\s*)(<[^>]+>):?(.*)$/);
      if (m) body = `${m[1]}<span class="tag">${esc(m[2])}</span>${esc(m[3])}`;
    } else if (kind === 'snd') {
      body = `<span class="snd">${esc(raw)}</span>`;
    }
    // 声音/变量高亮（行内）
    body = body
      .replace(/(\{@[^}]*\})/g, '<span class="snd">$1</span>')
      .replace(/(\{[A-Za-z0-9_@/.\-]+\})/g, '<span class="snd">$1</span>');
    return `<div class="sl ${kind} ${sel}" data-line="${n}">
      <span class="no">${n}</span><span class="tx">${body || '&nbsp;'}</span></div>`;
  }
  function lineKind(t) {
    const s = String(t || '').trim();
    if (!s) return 'blank';
    if (s.charAt(0) === '#') return 'head';
    if (/^\[[^\]]+\]:/.test(s)) return 'say';
    if (s.charAt(0) === '<') return 'cmd';
    if (s.charAt(0) === '{') return 'snd';
    return 'plain';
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
    root.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = (e) => {
        if (e.target.closest('[data-close]')) return;
        S.active = b.dataset.tab; S.sel = null; S.selDiff = null; S.page = 0; S.menu = null;
        render();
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
      b.ondblclick = () => { S.sel = mediaOf(t)[i] || null; doApply(); };
      b.oncontextmenu = (e) => { e.preventDefault(); S.sel = mediaOf(t)[i] || null; openCardMenu(e); };
    });
    root.querySelectorAll('[data-diffcard]').forEach((b) => {
      const i = Number(b.dataset.diffcard);
      b.onclick = e => pickDiff(activeTab().name,i,e);
      b.ondblclick = () => doApplyDiff();
    });
    root.querySelectorAll('[data-line]').forEach((rowEl) => {
      rowEl.onclick = () => selectLine(Number(rowEl.dataset.line), rowEl);
      rowEl.ondblclick = () => {
        const n = Number(rowEl.dataset.line);
        copyText(MW.CommandZh.show(MW.getLine(n) || ''));
      };
      rowEl.oncontextmenu = (e) => { e.preventDefault(); selectLine(Number(rowEl.dataset.line), rowEl); openLineMenu(e, Number(rowEl.dataset.line)); };
    });
    root.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => editAction(b.dataset.edit); });
    root.querySelectorAll('.en-row .val[data-val-act], .en-row .val[data-copy-val]').forEach((vEl) => {
      vEl.onclick = (e) => {
        if ((e.altKey || !vEl.dataset.valAct) && vEl.dataset.copyVal !== undefined) {
          copyText(vEl.dataset.copyVal);
          return;
        }
        if (vEl.dataset.valAct) editAction(vEl.dataset.valAct);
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
    root.querySelectorAll('[data-step]').forEach((b) => {
      b.onclick = () => stepValue(b.dataset.step, Number(b.dataset.dir) * Number(b.dataset.by || 1));
    });
    root.querySelectorAll('[data-batch-media]').forEach(b=>b.onclick=()=>batchAdd(b.dataset.batchMedia));
    root.querySelectorAll('[data-newmedia]').forEach((b) => {
      b.onclick = async () => {
        const type = b.dataset.newmedia;
        const meta = TYPE_META[type] || {};
        // 文件类素材：弹系统资源管理器选择本机文件并导入（回声工坊原生交互）。
        // 位置类（Pos/Grid/Curve）没有文件，仍走新建默认对象。
        const hasFile = (MEDIA_DEFAULTS[type] || []).some(([k]) => ['filepath', 'fontfile'].includes(k));
        if (hasFile && MW.native?.isNative?.()) {
          const kind = meta.editor === 'Text' ? 'font' : (type === 'Audio' || type === 'BGM' ? 'audio' : 'image');
          const paths = await MW.native.pickFiles(kind, true);
          if (!paths.length) return;
          return importMediaPaths(type, paths);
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
    const normal = root.querySelector('#enNormal');
    if (normal) normal.onchange = () => { S.normalOnly = normal.checked; render(); };
    const regex = root.querySelector('#enRegex');
    if (regex) regex.onchange = () => { S.qRegex = regex.checked; render(); };
    const filter = root.querySelector('#enFilter');
    if (filter) filter.onchange = () => { S.filter = filter.value; render(); };
    const search = root.querySelector('#enSearch');
    if (search) {
      search.oninput = () => { if (activeTab() && activeTab().kind === 'script') S.scriptQ = search.value; else S.q = search.value; render(); refocus('#enSearch'); };
      search.onkeydown = (e) => {
        if (e.key === 'Enter') render();
        else if (e.key === 'Escape' && search.value) {
          e.preventDefault(); e.stopPropagation();
          if (activeTab() && activeTab().kind === 'script') S.scriptQ = ''; else S.q = '';
          render(); refocus('#enSearch');
        }
      };
    }
    const cq = root.querySelector('#enCharQ');
    if (cq) {
      cq.oninput = () => { S.charQ = cq.value; render(); refocus('#enCharQ'); };
      cq.onkeydown = (e) => {
        if (e.key === 'Escape' && cq.value) {
          e.preventDefault(); e.stopPropagation();
          S.charQ = ''; render(); refocus('#enCharQ');
        }
      };
    }
    // 画布
    bindCanvas();
  }

  function refocus(sel) {
    const el = root.querySelector(sel);
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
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

  function bindCanvas() {
    const cv = root.querySelector('#enCanvas');
    if (!cv) return;
    const vp = cv.querySelector('#cvViewport');
    const inner = cv.querySelector('#cvInner');
    const W = (MW.S.tl && MW.S.tl.width) || 1920;
    const H = (MW.S.tl && MW.S.tl.height) || 1080;
    if (!vp || !inner) return;
    const k = Math.min(vp.clientWidth / W, vp.clientHeight / H) || 1;
    const ox = Math.max(0, (vp.clientWidth - W * k) / 2);
    const oy = Math.max(0, (vp.clientHeight - H * k) / 2);
    inner.style.left = ox + 'px';
    inner.style.top = oy + 'px';
    inner.style.transform = `scale(${k})`;
    const obj = canvasTarget();
    if (!obj) return;
    const toStage = (cx, cy) => {
      const r = vp.getBoundingClientRect();
      return [Math.round((cx - r.left - ox) / k), Math.round((cy - r.top - oy) / k)];
    };
    const objEl = cv.querySelector('.cv-obj');
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (S.pickPos || e.altKey) {
        const key = (S.pickPos && S.pickKey) || 'pos';
        patchMedia(obj.name, { [key]: toStage(e.clientX, e.clientY) }, '设置位置');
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
        const base = which === 'p1' ? def.p1 : (def.p2 || def.p1);
        S.ipwSel = { id, which };
        cv.querySelectorAll('.ipw-dot').forEach((x) => x.classList.remove('selected'));
        dotEl.classList.add('selected');
        drag = { kind: 'ipw', name: obj.name, obj, def, which, base: base.slice(), k, el: dotEl, p2: (def.p2 || base).slice() };
        return;
      }
      // 清空交互点选中
      if (S.ipwSel) { S.ipwSel = null; cv.querySelectorAll('.ipw-dot.selected').forEach((x) => x.classList.remove('selected')); }
      if (!objEl || !e.target.closest('.cv-obj')) return;
      // 官方：字体/音频类没有 pos 字段，不能整体拖动；位置类通过橙色点编辑
      if (['Text', 'RichText', 'StrokeText', 'HPLabel', 'Audio', 'BGM'].includes(obj.type)) return;
      e.preventDefault();
      const p0 = Array.isArray(obj.args.pos) ? obj.args.pos.slice() : [0, 0];
      drag = { kind: 'obj', name: obj.name, base: p0, sx: e.clientX, sy: e.clientY, k, el: objEl };
      objEl.classList.add('dragging');
    });
  }
  function onDragMove(e) {
    if (!drag) return;
    if (drag.kind === 'ipw') {
      const p = [Math.round((e.clientX - (drag.vpRect ? drag.vpRect.left : 0))), 0];
      // 以舞台坐标换算（复用与 bindCanvas 一致的缩放）
      const cv = root && root.querySelector('#enCanvas');
      const vp = cv && cv.querySelector('#cvViewport');
      if (!vp) return;
      const r = vp.getBoundingClientRect();
      const W = (MW.S.tl && MW.S.tl.width) || 1920, H = (MW.S.tl && MW.S.tl.height) || 1080;
      const kk = Math.min(r.width / W, r.height / H) || 1;
      const ox = Math.max(0, (r.width - W * kk) / 2), oy = Math.max(0, (r.height - H * kk) / 2);
      const np = [Math.round((e.clientX - r.left - ox) / kk), Math.round((e.clientY - r.top - oy) / kk)];
      drag.el.style.left = np[0] + 'px'; drag.el.style.top = np[1] + 'px';
      drag.now = np;
      return;
    }
    const dx = Math.round((e.clientX - drag.sx) / (drag.k || 1));
    const dy = Math.round((e.clientY - drag.sy) / (drag.k || 1));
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
      const patch = ipwPatch(d.def, d.which, p1, p2, d.obj);
      patchMedia(d.name, patch, '调整' + IPW_HELP[d.def.color]);
      return;
    }
    if (d.now) patchMedia(d.name, { pos: d.now }, '拖动位置');
  }

  function selectLine(n, rowEl) {
    S.lineSel = n;
    if (MW.S.selection) MW.S.selection.line = n;
    root.querySelectorAll('.sl.sel').forEach((el) => el.classList.remove('sel'));
    if (rowEl) rowEl.classList.add('sel');
    const cl = root.querySelector('.en-codeline');
    if (cl) cl.textContent = `第 ${n} 行`;
    if (MW.emit) MW.emit('selection');
  }

  /* ---------------- 右键菜单 ---------------- */
  function menuAt(e, items) {
    const rect = root.getBoundingClientRect();
    S.menu = {
      x: Math.min(e.clientX - rect.left, rect.width - 190),
      y: Math.min(e.clientY - rect.top, rect.height - 160),
      items,
    };
    render();
    root.querySelectorAll('.en-menu [data-act]').forEach((b) => {
      b.onclick = (ev) => { ev.stopPropagation(); S.menu = null; act(b.dataset.act); };
    });
  }
  function openCardMenu(e) {
    const m = S.sel;
    const items = [];
    if (m) items.push(`<button data-act="apply">${icon('plus')}插入到第 ${lineOrOne()} 行后</button>`);
    if (m && (m.type === 'Audio' || m.type === 'BGM')) items.push(`<button data-act="preview">${icon('play')}试听</button>`);
    items.push(`<button data-act="copyName">${icon('copy')}复制名称</button>`);
    items.push(`<button data-act="copyPath">${icon('copy')}复制路径</button>`);
    items.push(`<button data-act="copySyntax">${icon('code')}复制语法</button>`);
    items.push(`<div class="sep"></div>`);
    items.push(`<button data-act="copyAttrs">${icon('copy')}复制属性</button>`);
    items.push(`<button data-act="pasteAttrs">${icon('plus')}粘贴属性 <kbd>Alt+V</kbd></button>`);
    items.push(`<button data-act="sortByName">${icon('filter')}按名称排序</button>`);
    items.push(`<button data-act="sortByType">${icon('filter')}按类型排序</button>`);
    items.push(`<button data-act="sortByLabel">${icon('filter')}按标签色排序</button>`);
    items.push(`<div class="sep"></div>`);
    if (m) items.push(`<button data-act="fixPreview">${icon('eye')}${S.fixed === m.name ? '解除固定预览' : '固定预览'} <kbd>Ctrl+E/Q</kbd></button>`);
    items.push(`<button data-act="canvasFull">${icon('fullscreen')}画布全屏 <kbd>Tab</kbd></button>`);
    if (m) items.push(`<button data-act="dupMedia">${icon('copy')}复制一份 <kbd>Ctrl+V</kbd></button>`);
    if (m) items.push(`<button data-act="deleteMedia">${icon('trash')}删除 <kbd>Delete</kbd></button>`);
    items.push(`<button data-act="pro">${icon('settings')}去专业模式</button>`);
    menuAt(e, items.join(''));
  }
  function openLineMenu(e, n) {
    const items = [
      S.sel ? `<button data-act="apply">${icon('plus')}在第 ${n} 行后插入「${esc(S.sel.name)}」</button>` : '',
      `<button data-act="copyLine" data-line="${n}">${icon('copy')}复制该行</button>`,
      `<button data-act="delLine">${icon('trash')}删除该行</button>`,
      `<button data-act="dupLine">${icon('copy')}复制该行到下一行</button>`,
      `<button data-act="pro">${icon('settings')}去专业模式编辑</button>`,
    ].filter(Boolean).join('');
    menuAt(e, items);
  }
  function lineOrOne() { return (MW.S.selection && MW.S.selection.line) || 1; }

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
      case 'closeProj': {
        if (MW.S.ui.dirty && !await MW.native.confirm('工程还有未保存的改动，确定关闭并回到专业模式？', '关闭工程')) break;
        MW.setMode('pro');
        break;
      }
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
      case 'searchClear': S.q = ''; S.filter = ''; S.scriptQ = ''; render(); break;
      case 'searchScript': S.scriptQ = (root.querySelector('#enSearch') || {}).value || ''; render(); break;
      case 'swap': toggleSwap(); break;
      case 'apply': doApply(); break;
      case 'applyDiff': doApplyDiff(); break;
      case 'preview': previewSound(); break;
      case 'copyName': copyText(S.sel && S.sel.name); break;
      case 'copyPath': copyText((S.sel && (S.sel.args.filepath || S.sel.args.image)) || ''); break;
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
      case 'fixPreview': {
        const m = S.sel;
        if (!m) return;
        S.fixed = S.fixed === m.name ? null : m.name;
        render();
        break;
      }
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
      case 'pgPrev': {
        const maxPage = scriptPageCount(t);
        S.page = Math.max(0, S.page - 1); S.page = Math.min(S.page, maxPage - 1);
        render(); break;
      }
      case 'pgNext': {
        const maxPage = scriptPageCount(t);
        S.page = Math.min(maxPage - 1, S.page + 1);
        render(); break;
      }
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
          ? '音频文件 (*.wav;*.ogg;*.mp3;*.flac;*.m4a)|*.wav;*.ogg;*.mp3;*.flac;*.m4a|所有文件 (*.*)|*.*'
          : '媒体文件 (*.png;*.jpg;*.webp;*.gif;*.mp4;*.webm)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm|所有文件 (*.*)|*.*';
      try {
        const r = await MW.api.dialogPick({ kind: 'open', title: `选择 ${m.type} · ${key}`, filter });
        if (!r.cancelled && r.path) host.querySelector('#enPathInput').value = MW.cleanPath ? MW.cleanPath(r.path) : r.path;
      } catch (e) { MW.toast('未能调用系统选择器：' + e.message, 'warn'); }
    };
    host.querySelector('#enPathOk').onclick = async () => {
      let v = MW.cleanPath ? MW.cleanPath(host.querySelector('#enPathInput').value) : host.querySelector('#enPathInput').value.trim();
      close();
      if (!v || v === (m.args[key] || '')) return;
      if ((m.type === 'Audio' || m.type === 'BGM') && key === 'filepath' && /\.(mp3|m4a|flac|aac|opus)$/i.test(v)) {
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
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') host.querySelector('#enPathOk').click(); if (ev.key === 'Escape') close(); });
  }

  /* 素材找回：用当前内存稿做快照。查询和预览不改变工程，确认后整批只压一个撤销点。 */
  let relocateBusy = false;
  const relFields={portrait:'独立立绘',music_override:'单句音乐',video:'视频',texture:'粒子贴图',bgm:'背景音乐',layer:'演出素材',variant:'图层差分',layer_tex:'演出贴图',eye_path:'眼睛',mouth_path:'口型',font_file:'字体',filepath:'素材',fontfile:'字体',fg_path:'前景',bg_path:'底图',sub_icon:'行内图标',eyepath:'眼睛',mouthpath:'口型',image:'图片',sound:'剧本声音'};
  const relPath=s=>(MW.cleanPath?MW.cleanPath(s):s.trim().replace(/^"(.*)"$/,'$1')).replace(/\\/g,'/');
  async function checkMediaMissing(){return (await MW.api.relink(MW.S.doc,{})).missing;}
  async function openRelocateDialog(preset,auto=false) {
    if(relocateBusy||!MW.S.doc||document.getElementById('mwRelink'))return;
    const doc=MW.S.doc,source=MW.S.source?.path||'',snapshot=JSON.stringify(doc),original=JSON.parse(snapshot);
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
          MW.mark('批量找回素材');Object.assign(doc,res.updated);syncMedia();close();MW.emit('doc');MW.compileNow();render();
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
    const engine = parts[0] || 'Aliyun';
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
    host.className = 'en-dlg';
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    // 系统声音（本机 speechSynthesis）
    const synth = window.speechSynthesis;
    const sysVoices = () => (synth?.getVoices?.() || []).map(v => ({ service:'System', voice:v.name, desc:v.name, lang:v.lang, styles:'', roles:'' }));
    const tabHTML = SERVICES.map(([svc, label]) => {
      const list = svc === 'System' ? sysVoices() : voicesOf(svc);
      const opts = list.map(v => `<option value="${esc(v.voice)}" ${v.voice === speaker ? 'selected' : ''}>${esc(v.desc)}</option>`).join('');
      const noRate = svc === 'Beats' || svc === 'System';   // 节奏音/系统禁用语速语调
      const noPitch = svc === 'System' || svc === 'Beats' || svc === 'Tencent';
      const rateVal = noRate ? 0 : rate, pitchVal = noPitch ? 0 : pitch;
      const azure = svc === 'Azure' ? `
        <div class="en-dlg-field"><label>风格<select class="select en-dlg-control" data-vc-style><option>general</option>${(list.find(v=>v.voice===speaker)?.styles||'').split(',').filter(Boolean).map(s=>`<option ${s===style?'selected':''}>${esc(s)}</option>`).join('')}</select></label></div>
        <div class="en-dlg-field"><label>强度<input class="input en-dlg-control" type="number" step="0.1" min="0.1" max="2" data-vc-degree value="${esc(degree)}"></label></div>
        <div class="en-dlg-field"><label>扮演<select class="select en-dlg-control" data-vc-role><option>Default</option>${(list.find(v=>v.voice===speaker)?.roles||'').split(',').filter(Boolean).map(s=>`<option ${s===roleplay?'selected':''}>${esc(s)}</option>`).join('')}</select></label></div>` : '';
      return `<div class="en-vc-tab" data-vc-tab="${svc}" style="display:${svc === engine ? '' : 'none'}">
        <div class="en-dlg-field en-vc-voice"><label>音源名：<select class="select en-dlg-control" data-vc-voice>${opts}</select></label><span class="en-vc-key" data-vc-key>${esc(speaker)}</span></div>
        ${azure}
        <div class="en-dlg-field"><label>语速：<input type="range" min="-500" max="500" step="10" value="${rateVal}" data-vc-rate ${noRate?'disabled':''}></label><input class="input en-dlg-control en-vc-num" type="number" min="-500" max="500" step="10" value="${rateVal}" data-vc-rate-num ${noRate?'disabled':''}></div>
        <div class="en-dlg-field"><label>语调：<input type="range" min="-500" max="500" step="10" value="${pitchVal}" data-vc-pitch ${noPitch?'disabled':''}></label><input class="input en-dlg-control en-vc-num" type="number" min="-500" max="500" step="10" value="${pitchVal}" data-vc-pitch-num ${noPitch?'disabled':''}></div>
      </div>`;
    }).join('');
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg en-vc-dlg" role="dialog" aria-label="选择音源" style="width:min(560px,92vw)">
        <div class="attr-head"><b>选择音源</b><span>${esc(name)} · ${esc(subtype)}</span><button data-close="1">×</button></div>
        <div class="en-vc-services">${SERVICES.map(([svc, label]) => `<button data-vc-svc="${svc}" class="${svc === engine ? 'on' : ''}">${label}</button>`).join('')}</div>
        <div class="en-vc-pad">${tabHTML}</div>
        <fieldset class="en-vc-preview"><legend>测试文本</legend><textarea class="input" data-vc-sample rows="5" placeholder="在这里输入你想要合成的文本！">在这里输入你想要合成的文本！</textarea></fieldset>
        <div class="tiny en-vc-notice" data-vc-notice></div>
        <div class="attr-foot en-vc-foot"><button data-vc-ok class="primary">确定</button><button data-vc-play>试听</button><button data-vc-save>保存</button><button data-vc-copy>复制</button></div>
      </div>`;
    document.body.appendChild(host);
    const notice = host.querySelector('[data-vc-notice]');
    let played = false, svc = engine;
    const tab = (s) => host.querySelector(`[data-vc-tab="${s}"]`);
    const sel = (s) => tab(s)?.querySelector('[data-vc-voice]');
    const key = (s) => tab(s)?.querySelector('[data-vc-key]');
    const clickSvc = (s) => {
      svc = s;
      host.querySelectorAll('[data-vc-svc]').forEach(b => b.classList.toggle('on', b.dataset.vcSvc === s));
      host.querySelectorAll('[data-vc-tab]').forEach(p => p.style.display = p.dataset.vcTab === s ? '' : 'none');
      notice.textContent = s === 'System' ? '系统音源：试听用本机语音；不连接外部服务。'
        : s === 'Beats' ? '节奏音：用音效名（SE-音效）或节奏音；语速语调固定。'
        : '此引擎只保存参数；试听使用系统默认语音，不连接外部配音服务。';
    };
    host.querySelectorAll('[data-vc-svc]').forEach(b => b.onclick = () => clickSvc(b.dataset.vcSvc));
    // 音源下拉 → 显示 key + 刷新 Azure 风格/扮演
    host.querySelectorAll('[data-vc-voice]').forEach(s => s.onchange = () => {
      const s0 = s.closest('[data-vc-tab]').dataset.vcTab;
      key(s0).textContent = s.value;
      if (s0 === 'Azure') {
        const v = voicesOf('Azure').find(x => x.voice === s.value);
        const st = tab('Azure').querySelector('[data-vc-style]'), ro = tab('Azure').querySelector('[data-vc-role]');
        st.innerHTML = '<option>general</option>' + (v?.styles||'').split(',').filter(Boolean).map(x=>`<option>${esc(x)}</option>`).join('');
        ro.innerHTML = '<option>Default</option>' + (v?.roles||'').split(',').filter(Boolean).map(x=>`<option>${esc(x)}</option>`).join('');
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
    const close = () => { synth?.removeEventListener?.('voiceschanged', clickSvc); if (played) MW.Sound.cancelSpeak(); host.remove(); };
    host.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
    synth?.addEventListener?.('voiceschanged', () => { // 系统声音异步到达时刷新「系统」标签
      const s = tab('System'); if (!s) return;
      const list = sysVoices(), box = s.querySelector('[data-vc-voice]');
      box.innerHTML = list.map(v => `<option value="${esc(v.voice)}">${esc(v.desc)}</option>`).join('');
      if (list.length) { box.value = list[0].voice; key('System').textContent = list[0].voice; }
    });
    clickSvc(engine);
    host.querySelector('[data-vc-ok]').onclick = () => {
      const v = build(); if (!v) return MW.toast('音源不能为空', 'warn');
      setCharCell(name, subtype, 'Voice', v); close(); render(); MW.toast('语音已写入角色表', 'ok', 1500);
    };
    host.querySelector('[data-vc-copy]').onclick = () => {
      const v = build() || cur;
      copyText(v + '\t' + (tab(svc)?.querySelector('[data-vc-rate-num]')?.value || 0) + '\t' + (tab(svc)?.querySelector('[data-vc-pitch-num]')?.value || 0));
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
      notice.textContent = '保存功能：请用「复制」取得参数，在配音台生成录音文件。';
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
    if (MW.mark) MW.mark('重命名角色');
    commitChars(lines);
    // RGL 广播交给 Rust（原版 rename_charactor 只动剧本里的说话人，角色表由上面落盘）
    const doc = MW.S.doc;
    try {
      const r = await MW.api.rename(doc, 'character', name, v);
      doc.rgl = r.rgl;
    } catch (e) {
      MW.toast('台词引用同步失败：' + (e && e.message ? e.message : e), 'err', 3800);
    }
    // portraits
    const p = doc.portraits || {};
    if (p[name]) { p[v] = p[name]; delete p[name]; }
    // 页签
    const tab = S.tabs.find((x) => x.id === 'char-' + name);
    if (tab) { tab.id = 'char-' + v; tab.name = v; S.active = tab.id; }
    if (S.selDiff) S.selDiff.name = v;
    MW.S.ui.dirty = true;
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    render();
    MW.toast('角色已重命名，台词引用已同步', 'ok', 1800);
  }
  async function renameDiff(name, old) {
    const v = await MW.native.prompt('新的差分名（会同步更新台词）', old, '重命名差分');
    if (!v || v === old) return;
    if (!validCharName(v)) return MW.toast('差分名只能用文字/数字/空格/下划线/连字符/点', 'warn');
    if (diffsOf(name).indexOf(v) >= 0) return MW.toast('这个差分名已存在', 'warn');
    const lines = charTableLines();
    const head = lines[0].split('\t').map((h) => h.trim());
    const si = head.indexOf('Subtype');
    lines.forEach((l, i) => {
      if (i === 0) return;
      const c = l.split('\t');
      if (c[0] === name && (c[si] || 'default') === old) { c[si] = v; lines[i] = c.join('\t'); }
    });
    if (MW.mark) MW.mark('重命名差分');
    commitChars(lines);
    const doc = MW.S.doc;
    try {
      const r = await MW.api.rename(doc, 'subtype', old, v, { charName: name });
      doc.rgl = r.rgl;
    } catch (e) {
      MW.toast('台词引用同步失败：' + (e && e.message ? e.message : e), 'err', 3800);
    }
    const p = doc.portraits || {};
    if (p[name] && p[name][old] != null) { p[name][v] = p[name][old]; delete p[name][old]; }
    if (S.selDiff) S.selDiff.diff = v;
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
      openPathPicker(a.slice(9));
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
    if (a === 'voice') {
      const tc = activeTab();
      if (!tc || tc.kind !== 'char') return;
      return openVoiceChooser(tc.name, S.selDiff ? S.selDiff.diff : 'default');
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
        const v = await MW.native.prompt('标色名（如 Lavender / 薰衣草粉）', m.args.label_color || 'Lavender');
        if (v) patchMedia(m.name, { label_color: v }, '设置标色');
        break;
      }
      case 'browsePath': case 'browseFont': {
        if (!m) return;
        const key = a === 'browseFont' ? 'fontfile' : 'filepath';
        const v = await MW.native.prompt('输入完整路径', m.args[key] || '');
        if (v) patchMedia(m.name, { [key]: v }, '设置路径');
        break;
      }
      case 'pickPos': case 'pickTextPos': {
        // 支持 pickPos:mt_pos 形式，把坐标写到指定字段（气球/动态气泡/聊天窗等）
        const key = a.indexOf(':') > 0 ? a.slice(a.indexOf(':') + 1) : (a === 'pickTextPos' ? 'textpos' : 'pos');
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
        void renameDiff(t.name, S.selDiff ? S.selDiff.diff : 'default');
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
        const v = await MW.native.prompt('该差分的立绘路径', portraitOf(t.name, d) || '');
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

  function previewSound() {
    const p = S.sel && (S.sel.args.filepath || S.sel.args.audio);
    if (!p) return MW.toast('这个材料没有音频文件', 'warn');
    const a = new Audio(MW.assetURL(p));
    a.volume = (MW.S.volume != null ? MW.S.volume : 0.7);
    a.play().catch(() => MW.toast('浏览器拦截了播放，先点一下页面再试', 'warn'));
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

  /* ---------- 剧本文件切换（修掉 source 被置空的 bug） ---------- */
  async function openEpisode(ep) {
    if (!ep) return;
    const src = MW.S.source;
    const cur = src && src.episode;
    const id = 'script-' + ep;
    if (ep === '当前剧本' && !cur) { S.lineSel=MW.S.selection.line; openTab({id:'script-current',kind:'script',ep:''});return; }
    if (ep === cur) {
      activateScript(ep);
      render();
      return;
    }
    if (!src || !src.path) {
      MW.toast('当前文档不是回声工坊工程，只能查看当前剧本', 'warn', 2600);
      if (!S.tabs.some((t) => t.id === id)) S.tabs.push({ id, kind: 'script', ep });
      S.active = id;
      render();
      return;
    }
    if(!await MW.confirmReplace())return;
    MW.toast('正在切换到 ' + ep + ' …', 'ok', 1500);
    // 切集前把当前集页签的内容存成快照（多页签并存，读旧集不乱）
    if (cur && MW.S.doc) {
      const oldTab = S.tabs.find((x) => x.kind === 'script' && x.ep === cur);
      if (oldTab) oldTab.rgl = MW.S.doc.rgl;
    }
    try {
      const r=await MW.replaceProject(()=>MW.api.rgpjOpen(src.path,ep),{source:true,keepTabs:true});
      if(!r)return;
      const realEp = r.episode || ep;
      const nid = 'script-' + realEp;
      if (!S.tabs.some((t) => t.id === nid)) S.tabs.push({ id: nid, kind: 'script', ep: realEp });
      S.active = nid;
      S.page = 0; S.lineSel = 0; S.sel = null; S.selDiff = null;
      syncMedia();
      render();
      MW.toast('已切换到 ' + MW.S.source.episode, 'ok', 1800);
    } catch (e) {
      MW.toast('切集失败：' + (e && e.message ? e.message : e), 'err', 3200);
    }
  }

  /* ---------------- 键盘 ---------------- */
  async function onKey(e) {
    if (!root || MW.S.mode !== 'normal') return;
    if(document.querySelector('#modalRoot.open'))return;
    const t0 = activeTab();
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    if (e.key === 'Escape') {
      if(t0?.kind==='char' && pickedDiffs.size){pickedDiffs.clear();diffAnchor='';render();return;}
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
        if (!S.sel) return MW.toast('先选一个材料再固定预览', 'warn');
        S.fixed = S.sel.name; render();
        return MW.toast('已固定预览，Ctrl+Q 解除', 'ok', 1600);
      }
      if (mediaTab && e.ctrlKey && String(e.key).toLowerCase() === 'q') {
        e.preventDefault();
        if (!S.fixed) return;
        S.fixed = null; render();
        return MW.toast('已解除固定预览', 'ok', 1400);
      }
      if (e.altKey && !e.ctrlKey && String(e.key).toLowerCase() === 'v') { e.preventDefault(); pasteAttributes(); return; }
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
    if (e.key === 'Delete' && t && t.kind === 'media' && S.sel) {
      e.preventDefault();
      if (await MW.native.confirm(`删除素材「${S.sel.name}」？`)) {
        const nm = S.sel.name;
        if (deleteMedia(nm)) { S.sel = null; render(); MW.toast(`已删除「${nm}」`, 'ok', 1500); }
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
        const all = String((MW.S.doc && MW.S.doc.rgl) || '').split('\n');
        const n = Math.max(1, Math.min(all.length, (S.lineSel || 1) + (e.key === 'ArrowDown' ? 1 : -1)));
        S.page = Math.max(0, Math.floor((n - 1) / PAGE));
        render();
        selectLine(n, root.querySelector(`.sl[data-line="${n}"]`));
        const el = root.querySelector(`.sl[data-line="${n}"]`);
        if (el) el.scrollIntoView({ block: 'center' });
        e.preventDefault();
        return;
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
      } else S.sel = list[nx];
      render();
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
    if (ln > 0) { S.lineSel = ln; if (MW.S.selection) MW.S.selection.line = ln; S.page = Math.max(0, Math.floor((ln - 1) / PAGE)); }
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
    const tryLoad = () => {
      if (MW.S && MW.S.doc) load();
      else setTimeout(tryLoad, 300);
    };
    tryLoad();
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onDocClick);
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    if (MW.on) {
      MW.on('project',({keepTabs}={})=>{
        if(!keepTabs){S.tabs=[];S.active='';}
        S.lineSel=S.page=0;S.sel=S.selDiff=null;S.menu=null;
        if(MW.S.source?.episode)activateScript(MW.S.source.episode);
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
        const obj = canvasTarget();
        if (!obj) return;
        if (['Animation', 'Sprite', 'Background', 'Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow', 'GroupedAnimation',
             'Text', 'RichText', 'StrokeText', 'HPLabel'].includes(obj.type)) {
          try { refreshCanvasOnly(); } catch (e) { /* 忽略单次重绘异常 */ }
        }
      }, 120));
      MW.on('compiled', () => {
        if (MW.S.mode !== 'normal') return;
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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();

  window.MWEcho = {
    reload: () => load(),
    locateMedia: () => openRelocateDialog(),
    state: S,
    open: (t) => openTab(t),
    openScript: (ep) => openEpisode(ep || MW.S.source?.episode || '当前剧本'),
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
})();
