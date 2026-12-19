/* Layer: domain
 * Responsibility: Pure parsing/serialization of echo-workshop media definition text (no DOM, no framework, no app state).
 * Depends on: window.MW.Shared (roundTo).
 * Exposes: MW.MediaCodec = { MEDIA_DEFAULTS, splitTop, parseVal, mediaArgs, splitArgs, parseMediaText, groupMedia, ser, argRange, patchMediaText }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const roundTo = (MW.Shared && MW.Shared.roundTo) || ((n, digits = 3) => {
    const p = Math.pow(10, digits);
    return Math.round(n * p) / p;
  });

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
  // 命名和位置参数共用分词。路径里的等号不是参数名，编辑时保留原来的空格。
  function mediaArgs(body, type) {
    let pos = 0, base = 0;
    return splitTop(body).map(part => {
      const head = part.match(/^\s*([a-zA-Z_]\w*)\s*=\s*/);
      const offset = head ? head[0].length : part.length - part.trimStart().length;
      const raw = part.slice(offset).trimEnd(), start = base + offset; base += part.length + 1;
      const key = head ? head[1] : part.trim() && !['Pos', 'FreePos'].includes(type) ? MEDIA_DEFAULTS[type]?.[pos++]?.[0] : null;
      return { key, raw, start, end: start + raw.length };
    });
  }
  function splitArgs(body, type) {
    const out = {};
    for (const arg of mediaArgs(body, type)) if (arg.key) out[arg.key] = parseVal(arg.raw);
    return out;
  }
  function parseMediaText(text) {
    const out = [];
    String(text || '').split('\n').forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.charAt(0) === '#') return;
      const m = line.match(/^([^=]+?)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/);
      if (!m) return;
      out.push({ name: m[1].trim(), type: m[2], args: splitArgs(m[3], m[2]), line: i });
    });
    return out;
  }
  function groupMedia(media, typeMeta) {
    const g = {};
    (media || []).forEach((m) => {
      const ed = typeMeta?.[m.type]?.editor;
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
    if (typeof v === 'number') return String(roundTo(v, 3));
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
    const type = line.slice(0, open).split('=').pop().trim();
    const arg = mediaArgs(body, type).findLast(x => x.key === key);
    if (arg) return { start: open + 1 + arg.start, end: open + 1 + arg.end };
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

  MW.MediaCodec = {
    MEDIA_DEFAULTS,
    splitTop,
    parseVal,
    mediaArgs,
    splitArgs,
    parseMediaText,
    groupMedia,
    ser,
    argRange,
    patchMediaText,
  };
})();
