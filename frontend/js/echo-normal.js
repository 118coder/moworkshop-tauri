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
    Pos: [{ t: 'Pos', n: '位置' }, { t: 'FreePos', n: '自由位置' }, { t: 'PosGrid', n: '点网格' }, { t: 'BezierCurve', n: '贝塞尔曲线' }],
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
    charOpen: {}, fold: {}, menu: null, ready: false,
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
  function splitArgs(body) {
    const out = {};
    splitTop(body || '').forEach((p) => {
      const i = p.indexOf('=');
      if (i < 0) return;
      out[p.slice(0, i).trim()] = parseVal(p.slice(i + 1));
    });
    return out;
  }
  function parseMediaText(text) {
    const out = [];
    String(text || '').split('\n').forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.charAt(0) === '#') return;
      const m = line.match(/^([^=]+?)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/);
      if (!m) return;
      out.push({ name: m[1].trim(), type: m[2], args: splitArgs(m[3]), line: i });
    });
    return out;
  }
  function groupMedia() {
    const g = {};
    S.media.forEach((m) => {
      const ed = (TYPE_META[m.type] || {}).editor || 'Background';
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
    const base = open + 1;
    let start = 0;
    const parts = splitTop(body);
    for (const p of parts) {
      const i = p.indexOf('=');
      if (i >= 0 && p.slice(0, i).trim() === key) {
        const lead = p.length - p.trimStart().length;
        const valueStart = base + start + lead + i + 1;
        return { start: valueStart, end: valueStart + (p.length - lead - i - 1) };
      }
      start += p.length + 1; // 逗号
    }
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
      if ((k === 'filepath' || k === 'fontfile') && filepath != null && k === 'filepath') val = filepath;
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
    const v = window.prompt(`批量新增「${label}」：每行一个文件完整路径`, '');
    if (!v) return;
    const paths = v.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!paths.length) return;
    let last = null;
    paths.forEach((p) => { last = addMedia(type, p, fileStem(p)) || last; });
    if (last) {
      S.sel = S.media.find((m) => m.name === last) || S.sel;
      render();
      MW.toast(`已批量新增 ${paths.length} 个「${label}」`, 'ok', 1800);
    }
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
    const defLine = (name) => lines.findIndex((l) => {
      const m = l.match(/^([^=]+?)\s*=/);
      return m && m[1].trim() === name;
    });
    const picked = [], rest = lines.slice();
    orderedNames.forEach((nm) => {
      const i = defLine(nm);
      if (i < 0) return;
      picked.push(rest[i]);
      rest[i] = null;
    });
    let out = [], k = 0;
    lines.forEach((l) => { out.push(l === null ? picked[k++] : l); });
    // 会有一种情况：rest[i] 被置 null 后 defLine 仍按原 lines 找，正确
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
      if (!(MW.S.episodes && MW.S.episodes.length)) {
        try { const e = await MW.api.episodes(); if (e && e.episodes) MW.S.episodes = e.episodes; } catch (_) { /* ignore */ }
      }
      if (!MW.S.doc || !MW.S.doc.media) {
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
      if (root) root.innerHTML = `<div style="grid-column:1/-1;padding:40px;color:#999">加载失败：${esc(e.message)}</div>`;
    }
  }

  /* ---------------- 页签 ---------------- */
  function tabTitle(t) {
    if (t.kind === 'media') return '媒体-' + (EDITORS.find((e) => e.key === t.type) || {}).label;
    if (t.kind === 'char') return '角色-' + t.name;
    return '剧本-' + t.ep;
  }
  function ensureTab() {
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
    const sc = captureScroll();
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
    restoreScroll(sc);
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
          onLine: (n) => { S.lineSel = n; if (MW.S.selection) MW.S.selection.line = n; },
        });
        if (ed) {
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
    const eps = MW.S.episodes || [];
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
          <button data-act="exportScripts" title="导出媒体库/角色表/剧本三件套">${icon('download')}</button>
          <button data-act="relocate" title="素材重定位（查找脱机素材）">${icon('folder')}</button>
          <button data-act="closeProj" title="关闭工程（回专业模式）">${icon('close')}</button>
        </div>

        <div class="en-sec">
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

        <div class="en-sec">
          <div class="en-sec-head" data-fold="chars"><i>${icon('chevron-down')}</i>角色配置
            <button class="add" data-act="newChar" title="新增角色">新增+</button></div>
          ${groups.length > 5 ? `<div class="en-mini-search">${icon('search')}
            <input id="enCharQ" placeholder="筛选角色…" value="${esc(S.charQ || '')}"></div>` : ''}
          <div class="en-chars" id="enChars" ${S.fold.chars ? 'style="display:none"' : ''}>
            ${groups.length ? groups.map((gr) => {
              const on = S.active === 'char-' + gr.name;
              const open = !!S.charOpen[gr.name];
              return `<div class="en-cgroup ${on ? 'active' : ''}">
                <button class="en-char" data-open="char-${esc(gr.name)}" title="${esc(gr.name)}">
                  <span class="dot" style="background:${esc(gr.color || '#bbb')}"></span>
                  <span class="nm">${esc(gr.name)}</span>
                  ${gr.diffs.length > 1 ? `<i class="sub">${gr.diffs.length}</i>` : ''}
                </button>
              </div>`;
            }).join('') : `<div class="en-empty-mini">（无角色）</div>`}
          </div>
        </div>

        <div class="en-sec">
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
      if (!g) { g = { name, color: color || '#bbb', diffs: [] }; map.set(name, g); }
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

  function charBody(t) {
    const diffs = diffsOf(t.name);
    const list = diffs.length ? diffs : ['default'];
    return `<div class="en-toolbar">
      <span class="en-crumb">角色 <b>${esc(t.name)}</b> · ${list.length} 个差分</span>
      <button class="en-swap" data-act="charPortrait" title="在专业模式里配置差分立绘">立绘映射</button>
    </div>
      <div class="en-grid-wrap">
        <div class="en-grid">
          ${list.map((d, i) => diffCardHTML(t.name, d, i)).join('')}
        </div>
      </div>`;
  }

  function cardHTML(m, i, t) {
    const meta = TYPE_META[m.type] || { label: m.type, color: '#d4529c', icon: 'layers' };
    const path = m.args.filepath || m.args.image || '';
    const isImg = path && /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
    const fit = m.type === 'Background' ? 'cover' : 'contain';
    const sel = (S.multi.indexOf(m.name) >= 0 || (S.sel && S.sel.name === m.name)) ? 'sel' : '';
    let body;
    if (isImg) body = `<img loading="lazy" src="${esc(MW.assetURL(path))}" alt="" style="object-fit:${fit}" onerror="this.style.display='none'">`;
    else if (['Text', 'RichText', 'StrokeText', 'HPLabel'].includes(m.type)) {
      body = `<div class="card-text-preview" style="color:${rgbaOf(m.args.color, '#333')}">测试文本 Aa 123</div>`;
    } else if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(m.type)) {
      body = `<div class="card-bubble-preview">测试气泡</div>`;
    } else if (m.type === 'PosGrid') {
      body = `<div class="card-grid-preview"></div>`;
    } else if (m.type === 'BezierCurve') {
      body = `<div class="card-curve-preview"><svg viewBox="0 0 100 60"><path d="M8 52 C 25 5, 70 5, 92 44" fill="none" stroke="#00aaaa" stroke-width="2"/></svg></div>`;
    } else if (m.type === 'BGM' || m.type === 'Audio') {
      body = `<div class="card-audio-preview">${icon(m.type === 'BGM' ? 'music' : 'volume')}<span>${esc(m.type)}</span></div>`;
    } else {
      body = `<div class="ph">${icon(meta.icon)}</div>`;
    }
    return `<button class="en-card ${sel}" data-card="${i}">
      <div class="head" style="background:${meta.color}">${esc(m.name)}</div>
      <div class="body">${body}</div>
    </button>`;
  }
  function diffCardHTML(name, diff, i) {
    const am = animMediaOf(name, diff);
    const p = (am && am.args.filepath) || portraitOf(name, diff);
    const sel = S.selDiff && S.selDiff.name === name && S.selDiff.diff === diff ? 'sel' : '';
    return `<button class="en-card ${sel}" data-diffcard="${i}">
      <div class="head" style="background:#d4529c">${esc(name)} ${i + 1} ${esc(diff)}</div>
      <div class="body">${p ? `<img loading="lazy" src="${esc(MW.assetURL(p))}" alt="" onerror="this.style.display='none'">` : `<div class="ph">${icon('user')}</div>`}</div>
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
    const out = [];
    const pos = vec(a.pos) || [0, 0];
    const add = (p) => [p[0] + pos[0], p[1] + pos[1]];
    const hasFrame = ['Animation', 'Sprite', 'Background', 'Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty);
    if (hasFrame) {
      const sc = Number(a.scale) || 1;
      // 官方用媒体实际尺寸画外框；拿不到尺寸时退回 200×112，只影响外框大小
      out.push({ id: 'g0', color: 'green', p1: pos, p2: [pos[0] + 200 * sc, pos[1] + 112 * sc], fields: ['pos', 'scale'], mode: 'posScale', base: pos.slice(), baseScale: sc });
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
  function previewContent(obj) {
    if (!obj) return '';
    const a = obj.args || {};
    const ty = obj.type;
    const path = a.filepath || a.image || '';
    const hasImg = path && /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
    if (['Text', 'RichText', 'StrokeText', 'HPLabel'].includes(ty)) {
      const size = Number(a.fontsize) || 40;
      const txt = ty === 'HPLabel' ? (a.marker || 'A/B').replace('A', '5').replace('B', '10') : '测试文本 Aa 123';
      const color = rgbaOf(a.color, 'rgba(0,0,0,1)');
      const edge = ty === 'StrokeText' ? `-webkit-text-stroke:${Math.max(1, Number(a.edge_width) || 1)}px ${rgbaOf(a.edge_color, '#fff')};` : '';
      return `<div class="cv-demo-text" style="font-size:${size}px;color:${color};${edge}">${esc(txt)}</div>`;
    }
    if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty)) {
      if (hasImg) return `<img src="${esc(MW.assetURL(path))}" draggable="false" alt="">`;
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
    if (hasImg) return `<img src="${esc(MW.assetURL(path))}" draggable="false" alt="">`;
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
    const left = isText ? W / 2 : isAbs ? 0 : pos[0];
    const top = isText ? H / 2 : isAbs ? 0 : pos[1];
    const tf = isText ? 'translate(-50%,-50%) scale(' + scale + ')' : isAbs ? 'none' : 'scale(' + scale + ')';
    const box = obj ? `<div class="cv-obj ${isText ? 'textish' : ''}" style="left:${left}px;top:${top}px;transform:${tf}">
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
        bubbleBox = `<div class="cv-obj" style="left:${bp[0]}px;top:${bp[1]}px;transform:scale(${bs});opacity:.96">
          ${previewContent(bm)}<i class="h tl"></i><i class="h tr"></i><i class="h bl"></i><i class="h br"></i></div>`;
      }
    }
    return `<div class="en-canvas ${S.pickPos ? 'picking' : ''} ${S.canvasFull ? 'full' : ''}" id="enCanvas">
      <div class="cv-ruler-x">${Array.from({ length: 19 }, (_, i) => `<i style="left:${(i / 18) * 100}%">${i || ''}</i>`).join('')}</div>
      <div class="cv-ruler-y">${Array.from({ length: 11 }, (_, i) => `<i style="top:${(i / 10) * 100}%">${i || ''}</i>`).join('')}</div>
      <div class="cv-viewport" id="cvViewport">
        <div class="cv-inner" id="cvInner" style="width:${W}px;height:${H}px">
          <div class="cv-grid" style="background-size:${W / 18}px ${H / 10}px"></div>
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
      return `<div class="en-group"><div class="en-group-head">基本信息</div>
        <div class="en-row"><label>提示</label><div class="val plain">从中间选一个材料</div></div></div>`;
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
      const fontRows = [
        pathRow('字体路径', 'fontfile', a.fontfile),
        numRow('字号', a.fontsize, 'fontsize', 1),
        colorRow('颜色', 'color', a.color),
        numRow('单行字数', a.line_limit, 'line_limit', 1),
      ];
      if (ty === 'StrokeText') {
        fontRows.push(colorRow('描边颜色', 'edge_color', a.edge_color));
        fontRows.push(numRow('描边宽度', a.edge_width, 'edge_width', 1));
        fontRows.push(selectRow('投影方向', 'projection', a.projection || 'C', ['C', 'E', 'W', 'N', 'S', 'NE', 'NW', 'SE', 'SW']));
      }
      if (ty === 'RichText') {
        fontRows.push(numRow('图标缩放', a.scale, 'scale', 0.1));
        fontRows.push(listRow('图标键', 'sub_key', a.sub_key));
        fontRows.push(listRow('图标文件', 'sub_icon', a.sub_icon));
      }
      if (ty === 'HPLabel') {
        fontRows.push(row('标记格式', a.marker || 'A/B', [btn('输入', 'edit:marker')]));
        fontRows.push(pathRow('前景图', 'fg_path', a.fg_path));
        fontRows.push(pathRow('背景图', 'bg_path', a.bg_path));
        fontRows.push(selectRow('对齐', 'align', a.align || 'left', ['left', 'center', 'right']));
        fontRows.push(numRow('宽度', a.width, 'width', 1));
        fontRows.push(numRow('重复', a.repeat, 'repeat', 1));
      }
      groups.push(group('字体', fontRows));
      return groups.join('');
    }
    if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty)) {
      const b = [
        pathRow('气泡图片', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('底图位置', 'pos', a.pos),
      ];
      if (ty !== 'ChatWindow') {
        b.push(refRow('主文本', 'Main_Text', a.Main_Text, 'Text', true));
        b.push(numRow('主文本行距', a.line_distance, 'line_distance', 0.1));
        b.push(numRow('预估行数', a.line_num_est, 'line_num_est', 1));
        if (ty === 'Balloon') {
          b.push(listRow('头文本', 'Header_Text', a.Header_Text));
          b.push(listRow('头文本位置', 'ht_pos', a.ht_pos));
          b.push(listRow('头文本旋转', 'ht_rotate', a.ht_rotate));
          b.push(listRow('头文本目标', 'ht_target', a.ht_target));
          b.push(listRow('头文本对齐', 'head_align', a.head_align));
        } else {
          b.push(refRow('头文本', 'Header_Text', a.Header_Text, 'Text', true));
          b.push(posRow('头文本位置', 'ht_pos', a.ht_pos));
          b.push(numRow('头文本旋转', a.ht_rotate, 'ht_rotate', 1));
          b.push(selectRow('头文本目标', 'ht_target', a.ht_target || 'Name', [{ v: 'Name', t: 'Name' }, { v: '显示名', t: '显示名' }]));
          b.push(selectRow('头文本对齐', 'head_align', a.head_align || 'left', ['left', 'center', 'right']));
        }
        b.push(posRow('主文本位置', 'mt_pos', a.mt_pos));
        if (ty === 'DynamicBubble') {
          b.push(posRow('主文本终点', 'mt_end', a.mt_end));
          b.push(selectRow('填充方式', 'fill_mode', a.fill_mode || 'stretch', [{ v: 'stretch', t: '拉伸' }, { v: 'collage', t: '拼贴' }]));
          b.push(selectRow('适配轴', 'fit_axis', a.fit_axis || 'free', [{ v: 'free', t: '自由' }, { v: 'vertical', t: '垂直' }, { v: 'horizontal', t: '水平' }]));
        } else {
          b.push(numRow('主文本旋转', a.mt_rotate, 'mt_rotate', 1));
        }
        b.push(selectRow('水平对齐', 'align', a.align || 'left', ['left', 'center', 'right']));
        b.push(selectRow('垂直对齐', 'vertical_align', a.vertical_align || 'top', ['top', 'center', 'bottom']));
      } else {
        b.push(listRow('子气泡键', 'sub_key', a.sub_key));
        b.push(listRow('子气泡', 'sub_Bubble', a.sub_Bubble));
        b.push(listRow('子立绘', 'sub_Anime', a.sub_Anime));
        b.push(listRow('子对齐', 'sub_align', a.sub_align));
        b.push(posRow('滚动起点', 'sub_pos', a.sub_pos));
        b.push(posRow('滚动终点', 'sub_end', a.sub_end));
        b.push(numRow('左边界', a.am_left, 'am_left', 1));
        b.push(numRow('右边界', a.am_right, 'am_right', 1));
        b.push(numRow('子项间距', a.sub_distance, 'sub_distance', 1));
      }
      groups.push(group(ty === 'ChatWindow' ? '聊天窗' : '气泡', b));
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
    if (ty === 'Animation' || ty === 'GroupedAnimation' || ty === 'BuiltInAnimation') {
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
        pathRow('眼睛图层', 'eyepath', a.eyepath),
        pathRow('嘴部图层', 'mouthpath', a.mouthpath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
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
    const bubbleOptions = [{ v: 'NA', t: '（无）' }].concat(S.media.filter((x) => ['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(x.type)).map((x) => ({ v: x.name, t: x.name })));
    const custom = charTableHead().filter((h) => ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'].indexOf(h) < 0);
    return `${group('角色', [
      row('角色名', name, [btn('重命名', 'renameChar')]),
      row('差分', d, [btn('重命名', 'renameDiff'), btn('切换', 'pickDiff')]),
      row('差分总数', String(diffsOf(name).length), []),
    ])}
    ${group('角色表字段', [
      selectRow('立绘 Animation', 'Animation', r.Animation || 'NA', animOptions, 'charmedia'),
      selectRow('气泡 Bubble', 'Bubble', r.Bubble || 'NA', bubbleOptions, 'charmedia'),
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
    return `<div class="en-group"><div class="en-group-head">${esc(title)}</div>${rows.filter(Boolean).join('')}</div>`;
  }
  function row(label, value, actions) {
    const acts = (actions || []).filter(Boolean).join('');
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" title="${esc(value)}">${esc(value)}</div>${acts}</div>`;
  }
  function btn(text, act) {
    return `<button class="mini" data-edit="${esc(act)}">${esc(text)}</button>`;
  }
  function numRow(label, value, key, step) {
    const v = value == null ? '' : value;
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val num" title="${esc(v)}">${esc(v === '' ? '（未设置）' : v)}</div>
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
      <span class="en-newlabel">新增</span>
      ${list.map((v) => `<button class="variant" data-newmedia="${v.t}" data-name="${esc(v.n)}"
        title="左键新增一个「${esc(v.n)}」；右键从文件批量新增">${esc(v.n)}</button>`).join('')}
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
      b.onclick = () => {
        const t = activeTab();
        const d = (diffsOf(t.name).length ? diffsOf(t.name) : ['default'])[i];
        S.selDiff = { name: t.name, diff: d };
        S.sel = animMediaOf(t.name, d);
        render();
      };
      b.ondblclick = () => { S.selDiff = null; doApplyDiff(); };
    });
    root.querySelectorAll('[data-line]').forEach((rowEl) => {
      rowEl.onclick = () => selectLine(Number(rowEl.dataset.line), rowEl);
      rowEl.ondblclick = () => {
        const n = Number(rowEl.dataset.line);
        copyText(String((MW.S.doc.rgl || '')).split('\n')[n - 1] || '');
      };
      rowEl.oncontextmenu = (e) => { e.preventDefault(); selectLine(Number(rowEl.dataset.line), rowEl); openLineMenu(e, Number(rowEl.dataset.line)); };
    });
    root.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => editAction(b.dataset.edit); });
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
    root.querySelectorAll('[data-newmedia]').forEach((b) => {
      b.onclick = () => {
        const nm = addMedia(b.dataset.newmedia);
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
      search.onkeydown = (e) => { if (e.key === 'Enter') { render(); } };
    }
    const cq = root.querySelector('#enCharQ');
    if (cq) cq.oninput = () => { S.charQ = cq.value; render(); refocus('#enCharQ'); };
    // 画布
    bindCanvas();
  }

  function refocus(sel) {
    const el = root.querySelector(sel);
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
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
  function act(name) {
    const t = activeTab();
    switch (name) {
      case 'save': MW.saveProject(); break;
      case 'settings': openProjectSettings(); break;
      case 'import': MW.Dialogs && MW.Dialogs.openImport && MW.Dialogs.openImport(); break;
      case 'export': MW.Dialogs && MW.Dialogs.openExport && MW.Dialogs.openExport(); break;
      case 'exportScripts': exportScripts(); break;
      case 'relocate': openRelocateDialog(); break;
      case 'closeProj': {
        if (MW.S.ui.dirty && !window.confirm('工程还有未保存的改动，确定关闭并回到专业模式？')) break;
        MW.setMode('pro');
        break;
      }
      case 'pro': MW.setMode('pro'); break;
      case 'reload': load(); break;
      case 'newTab': pickNewTab(); break;
      case 'newChar': {
        const v = window.prompt('新角色名', '新角色');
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
      case 'newEp': MW.setMode('pro'); MW.toast('新增剧本请用专业模式的导入/保存', 'ok', 1800); break;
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
        if (!window.confirm(`删除素材「${m.name}」？\n引用它的剧本行不会被自动改写。`)) return;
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
        if (!window.confirm(`删除差分「${t.name}.${d}」？台词引用不会自动删除。`)) return;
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
        if (!window.confirm(`删除整个角色「${t.name}」及其全部差分？台词引用不会自动删除。`)) return;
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
      case 'copyLine': copyText(String(MW.S.doc.rgl || '').split('\n')[(S.lineSel || 1) - 1] || ''); break;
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
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    const fld = (id, label, val) => `<label style="display:grid;gap:4px;font-size:12px;color:#4a5058">${label}
      <input id="${id}" value="${esc(val == null ? '' : val)}" style="height:32px;border:1px solid #cfd3d8;border-radius:4px;padding:0 8px"></label>`;
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="项目设置" style="width:min(640px,94vw)">
        <div class="attr-head"><b>项目设置</b><span>${esc(meta.name || '未命名工程')}</span><button data-close="1">×</button></div>
        <div style="padding:12px 16px;display:grid;gap:10px;grid-template-columns:1fr 1fr">
          ${fld('psName', '工程名', meta.name)}
          ${fld('psAuthor', '作者', meta.author)}
          ${fld('psCover', '封面路径', meta.cover)}
          ${fld('psLicence', '许可', meta.licence)}
          ${fld('psWidth', '画布宽', cfg.width)}
          ${fld('psHeight', '画布高', cfg.height)}
          ${fld('psFps', '帧率', cfg.frameRate)}
          ${fld('psZorder', '图层顺序（逗号分隔）', (cfg.zorder || []).join(','))}
          <label style="grid-column:1/-1;display:grid;gap:4px;font-size:12px;color:#4a5058">描述
            <textarea id="psDescribe" style="min-height:60px;border:1px solid #cfd3d8;border-radius:4px;padding:6px 8px">${esc(meta.describe || '')}</textarea></label>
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
  /** 官方“导出脚本三件套”：媒体库.txt / 角色配置.tsv / 每个剧本.rgl
   *  走 Rust 内核的「解析→按原版规则导出」，保证导出内容=编译所见（不再直接吐原文）。
   */
  async function exportScripts() {
    const doc = MW.S.doc;
    if (!doc) return MW.toast('没有打开工程', 'warn');
    try {
      const [m, c, r] = await Promise.all([
        MW.api.exportDoc(doc, 'media'),
        MW.api.exportDoc(doc, 'chars'),
        MW.api.exportDoc(doc, 'rgl-echo'),
      ]);
      downloadText(m.filename, m.content);
      downloadText(c.filename, c.content);
      downloadText(r.filename, r.content);
      MW.toast('已导出媒体库 / 角色配置 / 剧本三个文件', 'ok', 2200);
    } catch (e) {
      MW.toast('导出失败：' + (e && e.message ? e.message : e), 'err', 4200);
    }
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
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="选择文件路径" style="width:min(620px,92vw)">
        <div class="attr-head"><b>选择文件路径</b><span>${esc(m.type)} · ${esc(key)}</span><button data-close="1">×</button></div>
        <div style="padding:12px 16px">
          <input class="en-path-input" id="enPathInput" value="${esc(m.args[key] || '')}" placeholder="输入或粘贴完整路径"
            style="width:100%;height:34px;padding:0 10px;border:1px solid #cfd3d8;border-radius:4px;font:12px var(--font-mono,Consolas,monospace)">
          <div style="margin-top:10px;max-height:300px;overflow:auto;border:1px solid #e3e5e8;border-radius:4px">
            ${known.length ? known.map((p) => `<button class="en-path-item" data-path="${esc(p)}"
              style="display:block;width:100%;text-align:left;padding:6px 10px;border:0;border-bottom:1px solid #f0f1f2;background:#fff;font:11px var(--font-mono,Consolas,monospace);cursor:pointer">${esc(p)}</button>`).join('')
              : '<div style="padding:14px;color:#8b9199;font-size:12px">工程里还没有可参考的路径，请直接输入</div>'}
          </div>
        </div>
        <div class="attr-foot"><span></span><span class="sp"></span>
          <button data-close="1">取消</button><button class="primary" id="enPathOk">确定</button></div>
      </div>`;
    document.body.appendChild(host);
    const close = () => host.remove();
    host.querySelectorAll('[data-close]').forEach((b) => b.onclick = close);
    host.querySelectorAll('[data-path]').forEach((b) => b.onclick = () => { host.querySelector('#enPathInput').value = b.dataset.path; });
    host.querySelector('#enPathOk').onclick = () => {
      const v = host.querySelector('#enPathInput').value.trim();
      close();
      if (v !== (m.args[key] || '')) { patchMedia(m.name, { [key]: v }, '设置' + key); render(); }
    };
    const inp = host.querySelector('#enPathInput');
    inp.focus();
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') host.querySelector('#enPathOk').click(); if (ev.key === 'Escape') close(); });
  }

  /* ================= 官方素材重定位 =================
   * 源码依据：GUI_FileManager.check_project_media_exist → GUI_CustomDialog.relocate_file
   *          → GUI_Relocate.RelocateFile（序号/媒体名/文件名/脱机路径/新路径 + 全部脱机/脱机/搜索/确定）
   * 服务端 /api/media/check 与 /api/media/scan 只做文件系统判定与目录搜索，回写仍在前端 doc.media。
   */
  const BUILTIN_MEDIA = ['black', 'white', 'greenscreen', 'notetext', 'empty'];
  let relocateBusy = false;

  function mediaPathField(m) {
    if (!m || !m.args) return null;
    if (Object.prototype.hasOwnProperty.call(m.args, 'filepath')) return 'filepath';
    if (Object.prototype.hasOwnProperty.call(m.args, 'fontfile')) return 'fontfile';
    return null;
  }
  function isRelocatablePath(raw) {
    const t = String(raw == null ? '' : raw).trim();
    return !!t && t !== 'None' && t.charAt(0) !== '$' && BUILTIN_MEDIA.indexOf(t) < 0;
  }
  /* 老内核没有 /api/media/check 时，用 /api/asset 逐个探测：404=缺失，200/403=可用 */
  async function probeMissingByAsset() {
    const miss = [];
    for (const m of S.media) {
      const field = mediaPathField(m);
      if (!field) continue;
      const raw = m.args[field];
      if (!isRelocatablePath(raw)) continue;
      const clean = String(raw).replace(/\\/g, '/');
      let status = 0;
      try { const r = await fetch('/api/asset?path=' + encodeURIComponent(clean), { method: 'HEAD' }); status = r.status; }
      catch (_) { status = 404; }
      if (status === 404 || status === 0) {
        miss.push({ name: m.name, path: clean, file: clean.split('/').pop(), field });
      }
    }
    return miss;
  }
  async function checkMediaMissing() {
    try {
      const r = await MW.api.mediaCheck();
      return (r && r.missing) || [];
    } catch (e) {
      if (e && e.status === 404) return probeMissingByAsset();
      throw e;
    }
  }

  /** 打开重定位弹窗；preset 为空则先向服务端检测。 */
  async function openRelocateDialog(preset) {
    if (relocateBusy) return;
    let missing = preset;
    if (!missing) {
      relocateBusy = true;
      try { missing = await checkMediaMissing(); }
      catch (e) { relocateBusy = false; return MW.toast('检测素材失败：' + e.message, 'err'); }
      relocateBusy = false;
    }
    if (!missing || !missing.length) return MW.toast('所有素材都在线，无需重定位', 'ok', 1800);

    const rows = missing.map((x, i) => ({
      no: i + 1, name: x.name, file: x.file || String(x.path || '').split('/').pop(),
      field: x.field || 'filepath', invalid: x.path || '', next: '',
    }));
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:9600;pointer-events:auto';
    const rowHTML = (r) => `<tr data-row="${r.no - 1}">
        <td style="padding:5px 6px;text-align:center;color:#8b9199">${r.no}</td>
        <td style="padding:5px 6px">${esc(r.name)}</td>
        <td style="padding:5px 6px;font-family:var(--font-mono,Consolas,monospace);font-size:11px">${esc(r.file)}</td>
        <td style="padding:5px 6px;font-family:var(--font-mono,Consolas,monospace);font-size:11px;color:#b04a4a;word-break:break-all" title="${esc(r.invalid)}">${esc(r.invalid)}</td>
        <td style="padding:5px 6px"><input class="rel-next" data-i="${r.no - 1}" value="${esc(r.next)}" placeholder="留空或点搜索"
          style="width:100%;min-width:180px;height:26px;border:1px solid #cfd3d8;border-radius:4px;padding:0 6px;font:11px var(--font-mono,Consolas,monospace)"></td>
      </tr>`;
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="重新定位媒体" style="width:min(1000px,96vw)">
        <div class="attr-head"><b>重新定位媒体</b><span id="relStat">[0/${rows.length}]</span><button data-close="1">×</button></div>
        <div style="padding:8px 12px;max-height:54vh;overflow:auto">
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead><tr style="background:#f5f6f7;color:#5a6068">
              <th style="padding:6px;width:44px">序号</th><th style="padding:6px;width:120px">媒体名</th>
              <th style="padding:6px;width:130px">文件名</th><th style="padding:6px">脱机路径</th><th style="padding:6px;width:34%">新路径</th>
            </tr></thead>
            <tbody>${rows.map(rowHTML).join('')}</tbody>
          </table>
        </div>
        <div class="attr-foot">
          <button id="relAll">全部脱机</button><button id="relOne">脱机</button><button id="relSearch">搜索目录</button>
          <span class="sp"></span><button data-close="1">取消</button><button class="primary" id="relOk">确定</button>
        </div>
      </div>`;
    document.body.appendChild(host);
    const close = () => host.remove();
    host.querySelectorAll('[data-close]').forEach((b) => b.onclick = close);

    const inputs = Array.from(host.querySelectorAll('.rel-next'));
    const rowEls = Array.from(host.querySelectorAll('tbody tr'));
    const stat = () => {
      const done = rows.filter((r) => r.next.trim()).length;
      const el = host.querySelector('#relStat');
      if (el) el.textContent = `[${done}/${rows.length}]`;
    };
    const syncRow = (i) => { const inp = inputs[i]; if (inp && inp.value !== rows[i].next) inp.value = rows[i].next; };
    inputs.forEach((inp) => {
      inp.oninput = () => { rows[Number(inp.dataset.i)].next = inp.value; stat(); };
      inp.onfocus = () => { rowEls.forEach((tr) => tr.classList.remove('sel')); const tr = inp.closest('tr'); if (tr) tr.classList.add('sel'); };
    });
    rowEls.forEach((tr) => tr.onclick = (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      rowEls.forEach((x) => x.classList.remove('sel'));
      tr.classList.add('sel');
    });

    host.querySelector('#relAll').onclick = () => {
      rows.forEach((r, i) => { r.next = '脱机'; syncRow(i); });
      stat();
    };
    host.querySelector('#relOne').onclick = () => {
      const sel = rowEls.map((tr, i) => tr.classList.contains('sel') ? i : -1).filter((i) => i >= 0);
      const idx = sel.length ? sel : [0];
      idx.forEach((i) => { rows[i].next = '脱机'; syncRow(i); });
      stat();
    };
    host.querySelector('#relSearch').onclick = async () => {
      const todo = rows.filter((r) => !r.next.trim());
      if (!todo.length) return MW.toast('所有条目都已处理', 'ok', 1500);
      const dir = window.prompt('输入要搜索的目录（绝对路径），例如 D:\\跑团\\工程\\assets', '');
      if (!dir) return;
      let res;
      try {
        res = await MW.api.mediaScan(dir, todo.map((r) => r.file));
        if (res && res.ok === false) throw new Error((res.error && res.error.message) || '搜索失败');
      } catch (e) {
        if (e && e.status === 404) return MW.toast('当前内核不支持目录搜索，请直接在新路径里手动填写', 'warn', 2600);
        return MW.toast('搜索失败：' + e.message, 'err');
      }
      const matches = (res && res.matches) || {};
      let n = 0;
      rows.forEach((r, i) => {
        if (r.next.trim()) return;
        const hit = matches[String(r.file).toLowerCase()];
        if (hit && hit.path) { r.next = hit.path; syncRow(i); n++; }
      });
      stat();
      MW.toast(n ? `搜索到 ${n} 个匹配文件` : '这个目录里没有找到同名文件', n ? 'ok' : 'warn', 2200);
    };
    host.querySelector('#relOk').onclick = () => {
      if (rows.some((r) => !r.next.trim())) {
        return MW.toast('还有尚未处理的待定位文件！\n请完成搜索，或将设置为脱机。', 'warn', 2600);
      }
      let text = MW.S.doc && MW.S.doc.media;
      let n = 0;
      rows.forEach((r) => {
        const v = r.next.trim();
        if (v === 'None' || v === '脱机' || v === 'Offline') return;
        const t = patchMediaText(text, r.name, r.field, v);
        if (t != null) { text = t; n++; }
      });
      close();
      if (n) {
        if (MW.mark) MW.mark('素材重定位');
        MW.S.doc.media = text;
        MW.S.ui.dirty = true;
        syncMedia();
        if (MW.compileNow) MW.compileNow();
        if (MW.emit) MW.emit('doc');
        render();
      }
      MW.toast(n ? `已重定位 ${n} 个素材` : '已全部标记为脱机', 'ok', 2200);
    };
  }

  /** 打开真正工程时自动检测一次（同一工程不重复弹） */
  function maybeRelocate() {
    const src = MW.S.source && MW.S.source.path;
    if (!src) return;
    // 无头验收/调试参数下不自动弹窗，避免打断脚本；工具栏按钮仍可手动打开
    const q = new URLSearchParams(location.search);
    if (q.get('shot') || q.get('media') || q.get('char') || q.get('rglmenu') || q.get('noReloc')) return;
    if (S.relocSrc === src) return;
    S.relocSrc = src;
    openRelocateDialog();
  }

  /** 官方语音选择器（GUI_VoiceChooser）：Voice 字段 = Engine::speaker[:style:degree:roleplay] */
  function openVoiceChooser(name, subtype) {
    const cur = charField(name, subtype, 'Voice') || 'NA';
    const parts = cur === 'NA' ? ['Aliyun', ''] : (cur.indexOf('::') >= 0 ? cur.split('::') : ['Aliyun', cur]);
    const engine = parts[0] || 'Aliyun';
    const rest = (parts[1] || '').split(':');
    const speaker = rest[0] || '';
    const style = rest[1] || 'Default';
    const degree = rest[2] || '1.0';
    const roleplay = rest[3] || 'Default';
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="语音选择" style="width:min(560px,92vw)">
        <div class="attr-head"><b>语音选择</b><span>${esc(name)} · ${esc(subtype)}</span><button data-close="1">×</button></div>
        <div style="padding:12px 16px;display:grid;gap:10px">
          <label style="display:grid;gap:4px;font-size:12px;color:#4a5058">引擎
            <select id="vcEngine" style="height:32px;border:1px solid #cfd3d8;border-radius:4px;padding:0 8px">
              ${['Aliyun', 'Azure', 'Tencent', 'Beats', 'System'].map((e) => `<option ${e === engine ? 'selected' : ''}>${e}</option>`).join('')}
            </select></label>
          <label style="display:grid;gap:4px;font-size:12px;color:#4a5058">音源 / 角色
            <input id="vcSpeaker" value="${esc(speaker)}" placeholder="例如 zh-CN-XiaoxiaoNeural / zhimi_emo"
              style="height:32px;border:1px solid #cfd3d8;border-radius:4px;padding:0 8px;font-family:var(--font-mono,Consolas,monospace)"></label>
          <div id="vcAzure" style="display:${engine === 'Azure' ? 'grid' : 'none'};gap:8px;grid-template-columns:1fr 1fr 1fr">
            <label style="display:grid;gap:4px;font-size:12px;color:#4a5058">风格<input id="vcStyle" value="${esc(style)}" style="height:32px;border:1px solid #cfd3d8;border-radius:4px;padding:0 8px"></label>
            <label style="display:grid;gap:4px;font-size:12px;color:#4a5058">程度<input id="vcDegree" value="${esc(degree)}" style="height:32px;border:1px solid #cfd3d8;border-radius:4px;padding:0 8px"></label>
            <label style="display:grid;gap:4px;font-size:12px;color:#4a5058">角色扮演<input id="vcRoleplay" value="${esc(roleplay)}" style="height:32px;border:1px solid #cfd3d8;border-radius:4px;padding:0 8px"></label>
          </div>
          <div class="tiny" style="color:#8b9199">语音合成后端未接入，本页只编辑角色表 Voice 字段；试听/合成留待内核支持。</div>
        </div>
        <div class="attr-foot"><button id="vcCopy">复制参数</button><span class="sp"></span>
          <button data-close="1">取消</button><button id="vcClear">清除语音</button><button class="primary" id="vcOk">确定</button></div>
      </div>`;
    document.body.appendChild(host);
    const close = () => host.remove();
    host.querySelectorAll('[data-close]').forEach((b) => b.onclick = close);
    host.querySelector('#vcEngine').onchange = (e) => {
      host.querySelector('#vcAzure').style.display = e.target.value === 'Azure' ? 'grid' : 'none';
    };
    const build = () => {
      const eng = host.querySelector('#vcEngine').value;
      const sp = host.querySelector('#vcSpeaker').value.trim();
      if (!sp) return '';
      if (eng === 'Azure') return `Azure::${sp}:${host.querySelector('#vcStyle').value.trim() || 'Default'}:${host.querySelector('#vcDegree').value.trim() || '1.0'}:${host.querySelector('#vcRoleplay').value.trim() || 'Default'}`;
      return `${eng}::${sp}`;
    };
    host.querySelector('#vcOk').onclick = () => {
      const v = build();
      if (!v) return MW.toast('音源不能为空', 'warn');
      setCharCell(name, subtype, 'Voice', v);
      close(); render();
      MW.toast('语音已写入角色表', 'ok', 1500);
    };
    host.querySelector('#vcClear').onclick = () => { setCharCell(name, subtype, 'Voice', 'NA'); close(); render(); };
    host.querySelector('#vcCopy').onclick = () => copyText(build() || cur);
  }

  function validCharName(s) {
    return /^[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af .\-]*$/.test(String(s || '').trim());
  }
  async function renameChar(name) {
    const v = window.prompt('新的角色名（会同步更新台词与角色表引用）', name);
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
    const v = window.prompt('新的差分名（会同步更新台词）', old);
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

  function editAction(a) {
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
      const v = window.prompt(`编辑「${key}」列表（JSON 数组，例如 [\"left\"] 或 [[100,100]]）`, JSON.stringify(cur == null ? [] : cur));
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
      inp.addEventListener('input', () => {
        const hex = inp.value.replace('#', '');
        const rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
        const al = window.prompt('透明度 0-255', String(cur[3] == null ? 255 : cur[3]));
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
        const v0 = window.prompt('输入 ' + key + ' 的数值（-500 ~ 500）', charField(tc.name, d, key) || '0');
        if (v0 == null) return;
        const n0 = Math.max(-500, Math.min(500, Number(v0)));
        if (isNaN(n0)) return MW.toast('请输入数字', 'warn');
        setCharCell(tc.name, d, key, String(n0));
        return render();
      }
      const v = window.prompt('输入 ' + key + ' 的数值', m && m.args[key] != null ? m.args[key] : '');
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
      const v = window.prompt('自定义列「' + key + '」的值', charField(tc.name, d, key) || '');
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
        const v = window.prompt('标记格式（A/B 会被替换为当前/最大值）', m.args.marker || 'A/B');
        if (v != null && v !== '') patchMedia(m.name, { marker: v }, '设置标记格式');
        break;
      }
      case 'rename': {
        if (!m && !(t && t.kind === 'char')) return;
        const old = m ? m.name : '';
        const v = window.prompt('新的媒体名（会同步更新剧本与角色表引用）', old);
        if (v && v !== old) void renameMedia(old, v);
        break;
      }
      case 'pickLabelColor': {
        if (!m) return;
        const v = window.prompt('标色名（如 Lavender / 薰衣草粉）', m.args.label_color || 'Lavender');
        if (v) patchMedia(m.name, { label_color: v }, '设置标色');
        break;
      }
      case 'browsePath': case 'browseFont': {
        if (!m) return;
        const key = a === 'browseFont' ? 'fontfile' : 'filepath';
        const v = window.prompt('输入完整路径', m.args[key] || '');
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
        const v = window.prompt('颜色，格式 r,g,b,a', Array.isArray(m.args.color) ? m.args.color.join(',') : '255,255,255,255');
        if (!v) return;
        const arr = v.split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n));
        if (arr.length) patchMedia(m.name, { color: arr }, '设置颜色');
        break;
      }
      case 'pickFont': {
        if (!m) return;
        const fonts = S.media.filter((x) => ['Text', 'RichText', 'StrokeText'].indexOf(x.type) >= 0).map((x) => x.name);
        if (!fonts.length) return MW.toast('工程里还没有字体材料', 'warn');
        const v = window.prompt('绑定字体材料：\n' + fonts.slice(0, 20).join('\n'), m.args.font || fonts[0]);
        if (v) patchMedia(m.name, { font: v }, '绑定字体');
        break;
      }
      case 'pickTextPos': {
        const v = window.prompt('文本位置，格式 x,y', Array.isArray(m.args.textpos) ? m.args.textpos.join(',') : '0,0');
        if (!v) return;
        const arr = v.split(',').map((x) => Number(x.trim())).filter((n) => !isNaN(n));
        if (arr.length === 2) patchMedia(m.name, { textpos: arr }, '设置文本位置');
        break;
      }
      case 'pickAlign': {
        const v = window.prompt('水平对齐：居中对齐 / 左对齐 / 右对齐', m.args.align || '居中对齐');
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
        if (!window.confirm(`删除差分「${t.name}.${d}」？台词引用不会自动删除。`)) return;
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
        if (!window.confirm(`删除整个角色「${t.name}」及其全部差分？台词引用不会自动删除。`)) return;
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
        const v = window.prompt('选择差分：\n' + ds.join('\n'), S.selDiff ? S.selDiff.diff : ds[0]);
        if (v && ds.indexOf(v) >= 0) { S.selDiff = { name: t.name, diff: v }; S.sel = animMediaOf(t.name, v); render(); }
        break;
      }
      case 'browseDiff': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : (diffsOf(t.name)[0] || 'default');
        const v = window.prompt('该差分的立绘路径', portraitOf(t.name, d) || '');
        if (v) { MW.setPortrait && MW.setPortrait(t.name, d, v); render(); }
        break;
      }
      case 'pickDiffMedia': {
        if (!t || t.kind !== 'char') return;
        const d = S.selDiff ? S.selDiff.diff : (diffsOf(t.name)[0] || 'default');
        const v = window.prompt('这个差分对应哪个立绘材料名？', (animMediaOf(t.name, d) || {}).name || '');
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
    if (ep === cur) {
      if (!S.tabs.some((t) => t.id === id)) S.tabs.push({ id, kind: 'script', ep });
      S.active = id;
      S.page = 0;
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
    if (MW.S.ui.dirty && !window.confirm('当前集还有未保存的改动。\n切换剧集会丢失这些改动；取消后可以先保存。\n\n确定继续？')) return;
    MW.toast('正在切换到 ' + ep + ' …', 'ok', 1500);
    // 切集前把当前集页签的内容存成快照（多页签并存，读旧集不乱）
    if (cur && MW.S.doc) {
      const oldTab = S.tabs.find((x) => x.kind === 'script' && x.ep === cur);
      if (oldTab) oldTab.rgl = MW.S.doc.rgl;
    }
    try {
      const r = await MW.api.rgpjOpen(src.path, ep);
      MW.S.doc = r.doc;
      MW.S.summary = r.summary || MW.S.summary;
      MW.S.diagnostics = r.diagnostics || { errors: [], warnings: [] };
      const eps = r.episodes || MW.S.episodes || [];
      MW.S.episodes = eps;
      MW.S.source = { kind: 'rgpj', path: r.sourcePath || src.path, episode: r.episode || ep, episodes: eps };
      const realEp = r.episode || ep;
      const nid = 'script-' + realEp;
      if (!S.tabs.some((t) => t.id === nid)) S.tabs.push({ id: nid, kind: 'script', ep: realEp });
      S.active = nid;
      S.page = 0; S.lineSel = 0; S.sel = null; S.selDiff = null;
      syncMedia();
      await MW.compileNow();
      if (MW.Stage && MW.Stage.prepare) MW.Stage.prepare();
      if (MW.emit) MW.emit('doc');
      render();
      MW.toast('已切换到 ' + MW.S.source.episode, 'ok', 1800);
    } catch (e) {
      MW.toast('切集失败：' + (e && e.message ? e.message : e), 'err', 3200);
    }
  }

  /* ---------------- 键盘 ---------------- */
  function onKey(e) {
    if (!root || MW.S.mode !== 'normal') return;
    const t0 = activeTab();
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    if (e.key === 'Escape') {
      if (S.canvasFull) { S.canvasFull = false; render(); return; }
      if (S.pickPos) { S.pickPos = false; render(); }
      if (S.swapFrom) { S.swapFrom = null; render(); }
      return;
    }
    // 官方 IPW：方向键微调选中交互点（Shift=100 / Ctrl=10 / 默认=1）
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
      if (window.confirm(`删除素材「${S.sel.name}」？`)) {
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
        S.selDiff = { name: t.name, diff: list[nx] };
        S.sel = animMediaOf(t.name, list[nx]);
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
      MW.on('doc', () => {
        if (MW.S.mode !== 'normal' || !S.ready) return;
        syncMedia();
        // 打开另一个真实工程后重新检测脱机素材（同一工程只弹一次）
        setTimeout(maybeRelocate, 500);
        // 普通模式左树/页签/属性必须跟随 doc 更新（导入、改名、切集后不再停在旧数据）
        clearTimeout(MW._normRenderTimer);
        MW._normRenderTimer = setTimeout(() => { try { render(); } catch (e) { console.error(e); } }, 120);
      });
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
    state: S,
    open: (t) => openTab(t),
    openScript: (ep) => openEpisode(ep),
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
    },
  };
})();
