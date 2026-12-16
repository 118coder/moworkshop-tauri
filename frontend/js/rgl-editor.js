/* 摸工坊 · 回声工坊交互完整复刻：RGL 可编辑剧本区 + TAE 文本联想引擎
 * 依据官方 GUI_Snippets.py、GUI_CodeView.py、RGLRightClick 逐条移植。
 * 设计原则：菜单和编辑区支持中文显示，提交时还原官方 RGL 语法。
 */
(function () {
  'use strict';
  const root = typeof MW === 'undefined' ? null : MW;
  if (!root) return;

  const esc = root.esc;

  /* ============ 官方 Snippets 数据（GUI_Snippets.py:25-159 逐条移植，取 zh）
   * 第 4 个元素 'sep' 表示“这一项后面跟一条分隔线”（官方字典里的 sepN 键），
   * 不是“这一项本身是分隔线”。 */
  const S = {
    command: [
      ['对话行', '[]:', 1], ['停顿', '<wait>:', 7, 'sep'],
      ['切换背景', '<background>:', 13], ['常驻立绘', '<animation>:()', 13],
      ['常驻气泡', '<bubble>:', 9], ['背景音乐', '<BGM>:', 6, 'sep'],
      ['设置', '<set:>:', 5], ['修改角色表', '<table:>:', 7],
      ['移动媒体', '<move:>:', 6], ['清空聊天窗', '<clear>:', 8, 'sep'],
      ['血量动画', '<hitpoint>:(描述,10,10,5)', 14],
      ['骰子动画', '<dice>:(描述,100,50,75),(描述,100,50,25)', 10, 'sep'],
      ['互动·双人交替', '<interactive>:mode=turn,weaken=dim', 32],
      ['互动·主角模式', '<interactive>:mode=host,host=,major=left', 28],
      ['互动·镜像翻转', '<interactive>:mirror,side=left,flip=1', 33],
      ['互动·立绘退场', '<interactive>:clear', 19, 'sep'],
      ['注释', '# ', 2],
    ],
    set: [
      ['默认切换效果-立绘', 'am_method_default', 19], ['默认切换效果-气泡', 'bb_method_default', 19],
      ['默认切换效果-背景', 'bg_method_default', 19], ['默认文字效果', 'tx_method_default', 19, 'sep'],
      ['无语音句子的播放速度', 'speech_speed', 14], ['句子的间隔时间', 'asterisk_pause', 16],
      ['对话行中效果的作用对象', 'inline_method_apply', 21], ['停用默认切换效果的条件', 'method_protocol', 17, 'sep'],
      ['非发言角色的立绘透明度', 'secondary_alpha', 17], ['非发言角色的立绘亮度', 'secondary_brightness', 22, 'sep'],
      ['默认切换时间-立绘', 'am_dur_default', 16], ['默认切换时间-气泡', 'bb_dur_default', 16],
      ['默认切换时间-背景', 'bg_dur_default', 16], ['默认文字效果时间', 'tx_dur_default', 16, 'sep'],
      ['动画曲线', 'formula', 9],
    ],
    am_dur: [['0', '0', 1], ['10', '10', 2], ['20', '20', 2], ['30', '30', 2], ['60', '60', 2], ['100', '100', 3]],
    tx_dur: [['1', '1', 1], ['2', '2', 1], ['3', '3', 1], ['10', '10', 2], ['30', '30', 2]],
    speed: [['220', '220', 3], ['300', '300', 3], ['600', '600', 3], ['900', '900', 3], ['1800', '1800', 4]],
    formula: [['线性', 'linear', 6], ['二次', 'quadratic', 9], ['反二次', 'quadraticR', 10], ['正S形', 'sigmoid', 7], ['右S形', 'right', 5], ['左S形', 'left', 4], ['正弦', 'sincurve', 8]],
    inline: [['全部', 'both', 4], ['立绘', 'animation', 9], ['气泡', 'bubble', 6], ['禁用', 'none', 4]],
    protocol: [['完全一致', 'identical', 9], ['同一角色', 'charactor', 9], ['同一差分名', 'subtype', 7], ['禁用', 'none', 4]],
    tx_met: [['全部', '<all=>', 5], ['逐字', '<w2w=>', 5], ['逐行', '<l2l=>', 5], ['滚动', '<run=>', 5]],
    bg_met: [['直接替换', '<replace=>', 9], ['延迟替换', '<delay=>', 7], ['交叉溶解', '<cross=>', 7], ['黑场', '<black=>', 7], ['白场', '<white=>', 7], ['推入', '<push=>', 6], ['覆盖', '<cover=>', 7]],
    ab_met: [['直接替换', '<replace=>', 9], ['交叉溶解', '<cross=>', 7], ['淡入淡出', '<black=>', 7], ['左进右出', '<black_pass_left_minor=>', 23], ['上进上出', '<black_leap_down_minor=>', 23], ['震动*', '<shake_in_minor=45>', 19]],
    rich: [['加粗', 'b', 2], ['斜体', 'i', 2], ['下划线', 'u', 2], ['删除线', 'x', 2, 'sep'], ['字体颜色', 'fg:', 3], ['底纹颜色', 'bg:', 3], ['字号', 'fs:', 3, 'sep'], ['换行', '#', 2]],
    unrich: [['加粗', '/b', 3], ['斜体', '/i', 3], ['下划线', '/u', 3], ['删除线', '/x', 3, 'sep'], ['字体颜色', '/fg', 4], ['底纹颜色', '/bg', 4], ['字号', '/fs', 4]],
    dot: [['.(差分)', '.', 1], [',(下一个)', ',', 1]],
  };

  /* ============ 项目数据查询（对齐官方 ref_char / ref_media） ============
   * S.doc.chars / S.doc.media 都是纯文本：chars 为 TSV，media 为 "名字 = Type(...)" 行。 */
  const CH_HEAD = ['Name', 'Subtype', 'Animation', 'Bubble', 'PitchRate', 'SpeechRate', 'Voice'];
  function doc() { return root.S && root.S.doc; }
  function charsText() { return (doc() && doc().chars) || ''; }
  function charRows() {
    const all = String(charsText()).split('\n').map((l) => l.replace(/\r$/, '').split('\t'));
    if (!all.length) return [];
    const head = all.shift().map((h) => h.trim());
    return all.filter((r) => r.length > 1).map((r) => {
      const o = {};
      head.forEach((h, i) => { o[h] = (r[i] == null ? '' : String(r[i])).trim(); });
      return o;
    });
  }
  function charNames() {
    const out = [];
    charRows().forEach((r) => { if (r.Name && out.indexOf(r.Name) < 0) out.push(r.Name); });
    return out;
  }
  function subTypes(name) {
    const out = [];
    charRows().forEach((r) => { if (r.Name === name && r.Subtype && out.indexOf(r.Subtype) < 0) out.push(r.Subtype); });
    return out;
  }
  function charHeader() {
    const first = String(charsText()).split('\n')[0] || '';
    return first.split('\t').map((h) => h.trim()).filter(Boolean);
  }
  function customCols() {
    return charHeader().filter((c) => CH_HEAD.indexOf(c) < 0);
  }
  function charField(name, subtype, field) {
    const rows = charRows();
    const hit = rows.find((r) => r.Name === name && r.Subtype === (subtype || 'default')) || rows.find((r) => r.Name === name);
    return hit ? hit[field] : '';
  }
  function mediaDefs() {
    const out = [];
    String((doc() && doc().media) || '').split('\n').forEach((raw) => {
      const line = raw.trim();
      if (!line || line.charAt(0) === '#') return;
      const m = line.match(/^([^=]+?)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/);
      if (m) out.push({ name: m[1].trim(), type: m[2], color:m[3].match(/\blabel_color\s*=\s*['"]([^'"]+)['"]/)?.[1]||'未标色' });
    });
    return out;
  }
  function mediaNames(kind) {
    const map = {
      anime: ['Animation', 'Sprite'], bubble: ['Bubble', 'Balloon', 'DynamicBubble'],
      text: ['Text', 'StrokeText', 'RichText', 'HPLabel'], pos: ['Pos', 'FreePos'],
      bezier: ['Pos', 'FreePos', 'BezierCurve'], posgrid: ['PosGrid'], freepos: ['FreePos'],
      background: ['Background'], audio: ['Audio'], bgm: ['BGM'], chatwindow: ['ChatWindow'],
    };
    const types = map[kind] || [kind];
    return mediaDefs().filter((m) => types.indexOf(m.type) >= 0).map((m) => m.name).sort();
  }
  function posCoords() {
    const set = [];
    mediaDefs().forEach((m) => {
      const raw = String((doc() && doc().media) || '');
      const line = raw.split('\n').find((l) => l.trim().indexOf(m.name + ' = ') === 0);
      if (!line) return;
      const mm = line.match(/pos\s*=\s*\(([-\d.\s]+),([-\d.\s]+)\)/);
      if (mm) { const c = `(${Math.round(+mm[1])},${Math.round(+mm[2])})`; if (set.indexOf(c) < 0) set.push(c); }
    });
    return set.sort();
  }

  /* ============ 官方 parse_up_down_stream：约 30 个上下文分支逐条移植 ============
   * Python 的 \w 默认匹配中文；JS 的 \w 仅 ASCII。用 U 字符类覆盖中日韩。 */
  const U = '\\u4e00-\\u9fff\\u3040-\\u30ff\\uac00-\\ud7af';
  const NR = (pat) => new RegExp(pat.replace(/@G@/g, '[\\w' + U + ']').replace(/@W@/g, '\\w' + U));
  function contextOf(up, down) {
    const D = down || '';
    if (up === '' && D === '') return { type: 'command' };
    if (NR('^\\[([@W@ \\.\\(\\)]+,)*$').test(up)) return { type: 'charactor', dot: false };
    if (NR('^\\[([@W@ \\.\\(\\)]+,)*([@W@ ]+(\\(\\d+\\))?)\\.$').test(up)) {
      const m = up.match(NR('^\\[([@W@ \\.\\(\\)]+,)*([@W@ ]+(\\(\\d+\\))?)\\.$'));
      return { type: 'subtype', name: m[2], dot: false };
    }
    if (NR('^\\[([@W@ \\.\\(\\)]+,){0,2}([@W@ \\.\\(\\)]+)$').test(up) && D !== '') {
      if (![',', '.'].includes(D[0])) {
        const m = up.match(NR('^\\[([@W@ \\.\\(\\)]+,){0,2}([@W@ \\.\\(\\)]+)$'));
        const name = m ? m[m.length - 1] : '';
        return { type: 'dot', comma: up.split(',').length - 1 < 2, dot: name.indexOf('.') < 0 };
      }
    }
    if (up === '<wait>:' && D === '') return { type: 'am_dur' };
    if (NR('^<background>(<@G@+(=\\d+)?>)?:$').test(up) && D === '') return { type: 'background' };
    if (NR('^<animation>(<@G@+(=\\d+)?>)?:\\(?(@G@+,)*$').test(up)) return { type: 'animation' };
    if (NR('^<bubble>(<@G@+(=\\d+)?>)?:$').test(up) && D === '') return { type: 'bubble' };
    if (NR('^<(BGM|bgm)>:$').test(up) && D === '') return { type: 'bgm' };
    if (NR('^\\[[@W@ \\.\\,\\(\\)]+\\](<@G@+(=\\d+)?>)?:[^\\\\"]+$').test(up) && D === '') {
      if (['>', '}'].includes(up[up.length - 1])) {
        if (/\{.*?\*.*?\}/.test(up)) return { type: 'audio', asterisk: false };
        return { type: 'audio', asterisk: true };
      }
      return { type: 'audio|tx_met' };
    }
    if (NR('^\\[[@W@ \\.\\,\\(\\)]+\\](<@G@+(=\\d+)>)?:[^\\\\"]+$').test(up) && /^\{.+\}$/.test(D)) return { type: 'tx_met' };
    if (NR('^\\[[@W@ \\.\\,\\(\\)]+\\](<@G@+(=\\d+)?>)?:[^\\\\"]+\\{@G@+;$').test(up) && D[0] === '}') return { type: 'am_dur' };
    if (NR('^\\[[@W@ \\.\\,\\(\\)]+\\](<@G@+(=\\d+)?>)?:[^\\\\"]*\\[$').test(up) && D.startsWith(']')) return { type: 'rich' };
    if ((up.endsWith('[fg:') || up.endsWith('[bg:')) && D.startsWith(']')) return { type: 'color' };
    if (up.endsWith('[fs:') && D.startsWith(']')) return { type: 'fontsize' };
    if (up === '<clear>:' && D === '') return { type: 'chatwindow' };
    if (up === '<set:' && D.slice(0, 2) === '>:') return { type: 'set' };
    if (NR('^<set:(@G@+)>:$').test(up) && D === '') {
      const k = up.match(NR('^<set:(@G@+)>:$'))[1];
      if (['am_dur_default', 'bb_dur_default', 'bg_dur_default', 'asterisk_pause', 'secondary_alpha', 'secondary_brightness'].includes(k)) return { type: 'am_dur' };
      if (['am_method_default', 'bb_method_default'].includes(k)) return { type: 'ab_met' };
      if (k === 'bg_method_default') return { type: 'bg_met' };
      if (k === 'tx_dur_default') return { type: 'tx_dur' };
      if (k === 'tx_method_default') return { type: 'tx_met' };
      if (k === 'formula') return { type: 'formula' };
      if (k === 'inline_method_apply') return { type: 'inline' };
      if (k === 'method_protocol') return { type: 'protocol' };
      if (k === 'speech_speed') return { type: 'speed' };
    }
    if (up === '<move:' && D.slice(0, 2) === '>:') return { type: 'move' };
    if (NR('^<move:(@G@+)>:([^\\+\\-]+?)$').test(up) && D === '') return { type: 'operator' };
    if (NR('^<move:(@G@+)>:((.+) *(\\+|\\-) *)?$').test(up) && D === '') return { type: 'posexp' };
    if (up === '<table:' && D.slice(0, 2) === '>:') return { type: 'charactor', dot: true };
    if (NR('^<table:([@W@ ]+)\\.$').test(up) && D.slice(0, 2) === '>:') {
      return { type: 'subtype', name: up.match(NR('^<table:([@W@ ]+)\\.$'))[1], dot: true };
    }
    if (NR('^<table:([@W@ ]+)\\.(@G@+)\\.$').test(up) && D.slice(0, 2) === '>:') return { type: 'columns' };
    if (up === '<background>' && D[0] === ':') return { type: 'bg_met' };
    if ((['<animation>', '<bubble>'].includes(up) || NR('^\\[[@W@ \\.\\,\\(\\)]+\\]$').test(up)) && D[0] === ':' && D.slice(1) !== 'NA') return { type: 'ab_met' };
    if (NR('(.+)<(@G@+)=$').test(up) && D[0] === '>') {
      const method = up.match(NR('(.+)<(@G@+)=$'))[2];
      return { type: ['w2w', 'l2l', 'all'].includes(method) ? 'tx_dur' : 'am_dur' };
    }
    return null;
  }

  /* ============ 菜单项构建（对齐官方 init_snippets_options / bulid_menu_from_dict） ============ */
  function menuItems(ctx) {
    const fixed = (key) => (S[key] || []).map((it) => ({ label: it[0], snippet: it[1], cpos: it[2], sep: it[3] === 'sep' }));
    const dyn = (labels, textFn, backFn) => labels.map((n) => ({ label: n, snippet: textFn(n), cpos: backFn(n) }));
    const head = (t) => ({ header: t });
    switch (ctx.type) {
      case 'command': return fixed('command');
      case 'set': return fixed('set');
      case 'am_dur': case 'tx_dur': case 'speed': case 'formula': case 'inline': case 'protocol':
      case 'bg_met': case 'tx_met': return fixed(ctx.type);
      case 'ab_met': return fixed('ab_met').concat([{ label: '（自定义）', act: 'customAb' }]);
      case 'rich': return [head('启用效果')].concat(fixed('rich'), [head('取消效果')], fixed('unrich'));
      case 'charactor': return dyn(charNames(), (n) => ctx.dot ? n + '.' : n, (n) => ctx.dot ? n.length + 1 : n.length);
      case 'subtype': {
        const out = dyn(subTypes(ctx.name), (n) => ctx.dot ? n + '.' : n, (n) => ctx.dot ? n.length + 1 : n.length);
        if (ctx.dot) {
          const cols = customCols();
          if (cols.length) out.push(head('（全部差分·自定义列）'), ...dyn(cols, (n) => n, (n) => n.length + 2));
        }
        return out;
      }
      case 'dot': return (S.dot || []).filter((d) => (d[0].indexOf('差分') >= 0 ? ctx.dot : ctx.comma)).map((d) => ({ label: d[0], snippet: d[1], cpos: d[2] }));
      case 'background': return [{ label: '（黑）', snippet: 'black', cpos: 5 }, { label: '（白）', snippet: 'white', cpos: 5 }]
        .concat(dyn(mediaNames('background'), (n) => n, (n) => n.length));
      case 'animation': return [{ label: '（无）', snippet: '<animation>:NA', cpos: 15, force: true }]
        .concat([{ label: '——', seponly: true }])
        .concat(dyn(mediaNames('anime'), (n) => n, (n) => n.length));
      case 'bubble': return [{ label: '（无）', snippet: '<bubble>:NA', cpos: 11, force: true }]
        .concat([{ label: '——', seponly: true }])
        .concat(dyn(mediaNames('bubble'), (n) => n + '("","")', (n) => n.length + 4))
        .concat(dyn(mediaNames('chatwindow'), (n) => n + '("","")', (n) => n.length + 4));
      case 'bgm': return [{ label: '（停止）', snippet: 'stop', cpos: 4 }, { label: '——', seponly: true }]
        .concat(dyn(mediaNames('bgm'), (n) => n, (n) => n.length))
        .concat([{ label: '——', seponly: true }, { label: '（导入文件）', act: 'importBGM' }]);
      case 'audio': return [
        { label: '（语音合成）', snippet: '{*}', cpos: 3, disabled: !ctx.asterisk },
        { label: '（导入文件）', act: 'importSE' }, { label: '——', seponly: true },
        { label: '（无）', snippet: '{NA}', cpos: 4 }, { label: '——', seponly: true },
      ].concat(dyn(mediaNames('audio'), (n) => '{' + n + '}', (n) => n.length + 1));
      case 'audio|tx_met': return [
        { label: '（语音合成）', snippet: '{*}', cpos: 3 }, { label: '（导入文件）', act: 'importSE' },
        { label: '——', seponly: true }, head('文字效果'),
      ].concat(fixed('tx_met'), [head('音效'), { label: '（无）', snippet: '{NA}', cpos: 4 }, { label: '——', seponly: true }])
        .concat(dyn(mediaNames('audio'), (n) => '{' + n + '}', (n) => n.length + 1));
      case 'chatwindow': return dyn(mediaNames('chatwindow'), (n) => n, (n) => n.length);
      case 'move': {
        const out = [head('自由位置')];
        out.push(...dyn(mediaNames('freepos'), (n) => n, (n) => n.length + 2));
        out.push(head('立绘'));
        out.push(...dyn(mediaNames('anime'), (n) => n, (n) => n.length + 2));
        out.push(head('气泡'));
        out.push(...dyn(mediaNames('bubble').concat(mediaNames('chatwindow')), (n) => n, (n) => n.length + 2));
        out.push(head('背景'));
        out.push(...dyn(mediaNames('background'), (n) => n, (n) => n.length + 2));
        return out;
      }
      case 'operator': return [{ label: '+', snippet: '+', cpos: 1 }, { label: '-', snippet: '-', cpos: 1 }];
      case 'posexp': {
        const out = [head('位置点')];
        out.push(...dyn(mediaNames('bezier'), (n) => n, (n) => n.length));
        out.push(head('点网格'));
        out.push(...dyn(mediaNames('posgrid'), (n) => n + '[0,0]', (n) => n.length + 5));
        const coords = posCoords();
        if (coords.length) { out.push(head('（坐标）')); out.push(...dyn(coords, (n) => n, (n) => n.length)); }
        return out;
      }
      case 'columns': return dyn(customCols(), (n) => n, (n) => n.length + 2);
      case 'color': return [{ label: '黑', snippet: '#000000', cpos: 8 }, { label: '白', snippet: '#ffffff', cpos: 8 }, { label: '——', seponly: true }, { label: '（选择颜色）', act: 'colorPicker' }];
      case 'fontsize': {
        const out = [];
        for (let i = 10; i <= 100; i += 10) out.push({ label: String(i), snippet: String(i), cpos: String(i).length + 1 });
        return out;
      }
      default: return [];
    }
  }

  /* ============ 8 色高亮（官方 monokai 语义，映射为简洁皮肤 token） ============ */
  function highlightLine(line) {
    if (!line) return '&nbsp;';
    const re = /(\{[^}]*\}|<[^<>]*>|〈[^〈〉]*〉|\[[^\]]*\]|\\(?:S|D|Z|W|NW)\[[^\]]*\]|\\WS|#.*$)/g;
    let out = '', last = 0, m;
    while ((m = re.exec(line))) {
      out += esc(line.slice(last, m.index));
      const t = m[0];
      let cls = 'k';
      if (t.startsWith('#')) cls = 'c';
      else if (t.startsWith('{')) cls = t.indexOf('*') >= 0 ? 'm' : 's';
      else if (t.startsWith('<') || t.startsWith('〈')) {
        cls = /^<(set|move|table)/.test(t) ? 'g' : 'm';
        if (/black|white|cross|replace|w2w|l2l|all|run|NA|stop/.test(t)) cls = 'k';
        if (/^<(?:particle|fx|camera|act|curtain|title|compose|video|interactive)\b|^〈(?:粒子|特效|镜头|动作|幕布|标题|演出|视频|互动)/i.test(t)) cls='o';
      } else if (t.startsWith('[')) cls = /^\[\/?(?:b|i|u|x|fs|fg|bg|a|p|n|switch|切换)(?:\]|:|=)/i.test(t)&&m.index>0?'r':'b';
      else if (t.startsWith('\\')) cls = 'r';
      out += `<span class="rgl-${cls}">${esc(t)}</span>`;
      last = re.lastIndex;
    }
    out += esc(line.slice(last));
    return out || '&nbsp;';
  }

  /* ============ 编辑器主类 ============ */
  let editor = null;

  // 点空白处收起补全/右键菜单（只绑一次，跨 render 重建仍有效）
  if (!document.__rglOutsideBound) {
    document.__rglOutsideBound = true;
    document.addEventListener('pointerdown', (e) => {
      ['#rglPopup', '#rglCtxMenu'].forEach((sel) => {
        const el = document.querySelector(sel);
        if (!el || el.hidden) return;
        if (e.target && e.target.closest && (e.target.closest(sel) || e.target.id === 'rglInput')) return;
        el.hidden = true;
      });
    });
  }

  function mount(host, opts) {
    if (!host) return null;
    opts = opts || {};
    // 浮层挂到 body，避免被 echo-normal 的 render() innerHTML 重建清掉
    let popup = document.querySelector('#rglPopup');
    let findbar = document.querySelector('#rglFindBar');
    if (!popup) {
      popup = document.createElement('div');
      popup.className = 'rgl-popup'; popup.id = 'rglPopup'; popup.hidden = true;
      document.body.appendChild(popup);
    }
    if (!findbar) {
      findbar = document.createElement('div');
      findbar.className = 'rgl-findbar'; findbar.id = 'rglFindBar'; findbar.hidden = true;
      findbar.innerHTML = `
        <input id="rglFindQ" placeholder="查找…"><button data-ract="findNext">查找</button>
        <input id="rglFindR" placeholder="替换为…"><button data-ract="replace">替换</button>
        <button data-ract="replaceAll">全部替换</button>
        <label><input type="checkbox" id="rglRegex">正则</label>
        <span id="rglFindInfo" class="rgl-findinfo"></span>
        <button data-ract="findClose">关闭</button>`;
      document.body.appendChild(findbar);
    } else {
      // 旧版本可能缺少计数标签
      if (!findbar.querySelector('#rglFindInfo')) {
        const sp = document.createElement('span'); sp.id = 'rglFindInfo'; sp.className = 'rgl-findinfo';
        findbar.insertBefore(sp, findbar.querySelector('[data-ract="findClose"]'));
      }
    }
    host.innerHTML = `
      <div class="rgl-editor" id="rglEditor">
        <div class="rgl-gutter" id="rglGutter"></div>
        <div class="rgl-area">
          <pre class="rgl-highlight" id="rglHighlight" aria-hidden="true"></pre>
          <textarea class="rgl-input" id="rglInput" spellcheck="false" autocomplete="off" wrap="off"></textarea>
        </div>
        <div class="rgl-rail">
          <button data-ract="save" title="保存 Ctrl+S">保存</button>
          <button data-ract="undo" title="撤销 Ctrl+Z">撤销</button>
          <button data-ract="redo" title="重做 Ctrl+Y">重做</button>
          <button data-ract="find" title="查找替换 Ctrl+F">查找</button>
          <button data-ract="tab" title="文本联想 Tab">联想</button>
          <span class="rgl-rail-sep"></span>
          <button data-ract="preview" title="播放预览">预览</button>
          <button data-ract="synth" title="朗读当前台词（使用系统语音）">试听</button>
          <button data-ract="dub" title="生成本机配音，试听后再回填">配音台</button>
          <button data-ract="exportpr" title="导出剪辑点 XML，不含媒体">PR</button>
          <button data-ract="exportvideo" title="导出视频">视频</button>
          <span class="rgl-rail-sep"></span>
          <button data-ract="asteriskAdd" title="给有语音的角色添加语音合成标记">加星标</button>
          <button data-ract="asteriskDel" title="移除星标语音/待合成标记">移星标</button>
          <button data-ract="intelImport" title="智能导入剧本">智能导入</button>
        </div>
      </div>`;

    const input = host.querySelector('#rglInput');
    const hl = host.querySelector('#rglHighlight');
    const gutter = host.querySelector('#rglGutter');
    const readOnly = !!opts.readOnly;
    if (readOnly) input.readOnly = true;
    if (readOnly) host.querySelector('.rgl-rail').style.display = 'none';

    let searchQ = '', searchRe = false, hits = [], hitCur = -1, activeLine = 0;
    let hist = [], hpos = -1, histTimer = null, lastSnap = '';

    function currentValue() { return input.value; }
    function pushHistory(force) {
      const v = input.value;
      if (!force && v === lastSnap) return;
      if (hpos >= 0 && hist[hpos] === v) { lastSnap = v; return; }
      hist = hist.slice(0, hpos + 1);
      hist.push(v);
      if (hist.length > 200) hist.shift();
      hpos = hist.length - 1;
      lastSnap = v;
    }
    function scheduleHistory() {
      if (readOnly) return;
      clearTimeout(histTimer);
      histTimer = setTimeout(() => pushHistory(false), 450);
    }
    function snapshot() { if (!readOnly) pushHistory(true); }
    function resetHistory() { hist = [input.value]; hpos = 0; lastSnap = input.value; }
    function applyHistory(dir) {
      if (readOnly || !hist.length) return;
      pushHistory(true);
      const next = Math.max(0, Math.min(hist.length - 1, hpos + dir));
      if (next === hpos) return dir < 0 ? root.undo() : root.redo();
      hpos = next;
      input.value = hist[hpos];
      lastSnap = input.value;
      commit(); refresh();
      input.focus();
    }

    function lineRanges() {
      // 搜索命中区间（用于镜像层高亮）
      if (!searchQ) return null;
      const val = input.value;
      let re;
      try { re = searchRe ? new RegExp(searchQ, 'g') : null; }
      catch (e) { return null; }
      const list = [];
      if (re) {
        let m;
        while ((m = re.exec(val))) {
          if (!m[0]) { re.lastIndex++; continue; }
          list.push({ start: m.index, end: m.index + m[0].length });
          if (list.length > 2000) break;
        }
      } else {
        let i = 0;
        while ((i = val.indexOf(searchQ, i)) >= 0) {
          list.push({ start: i, end: i + searchQ.length });
          i += searchQ.length || 1;
          if (list.length > 2000) break;
        }
      }
      return list;
    }
    function renderLine(line, start, ranges, n) {
      if (!ranges || !ranges.length) return highlightLine(line);
      // 把命中区间切成片段，命中段包 mark；未命中段照常着色
      let out = '', pos = 0;
      const end = start + line.length;
      ranges.forEach((r, idx) => {
        if (r.end <= start || r.start >= end) return;
        const a = Math.max(r.start, start) - start;
        const b = Math.min(r.end, end) - start;
        if (a > pos) out += highlightLine(line.slice(pos, a));
        out += `<mark class="rgl-hit${idx === hitCur ? ' cur' : ''}">${esc(line.slice(a, b))}</mark>`;
        pos = b;
      });
      if (pos < line.length) out += highlightLine(line.slice(pos));
      return out || '&nbsp;';
    }
    function refresh() {
      const val = input.value;
      const lines = val.split('\n');
      const ranges = lineRanges();
      let off = 0;
      hl.innerHTML = lines.map((l, i) => {
        const html = renderLine(l, off, ranges, i);
        off += l.length + 1;
        return html;
      }).join('\n') + '\n';
      const errs = currentErrors || [];
      gutter.innerHTML = lines.map((_, i) => {
        const n = i + 1;
        const err = errs.indexOf(n) >= 0;
        return `<div class="ln${n === activeLine ? ' active' : ''}${err ? ' err' : ''}" data-line="${n}" title="${err ? '这一行有语法错误' : '右键预览该行'}">${n}</div>`;
      }).join('');
      syncScroll();
      updateInfo();
    }
    function updateInfo() {
      const info = document.querySelector('#rglFindInfo');
      if (info) info.textContent = searchQ ? (hits.length ? `${hitCur + 1}/${hits.length}` : '0/0') : '';
    }
    function syncScroll() { hl.scrollTop = input.scrollTop; hl.scrollLeft = input.scrollLeft; gutter.scrollTop = input.scrollTop; }
    let lastEdit=0;
    function commit() {
      if (readOnly || !root.S.doc) return;
      if (root.S.doc.rgl === root.CommandZh.source(input)) return;
      if (Date.now()-lastEdit>900 || root.S.undo.at(-1)?.label!=='普通模式编辑') root.mark('普通模式编辑');
      lastEdit=Date.now(); root.commitSource(input);
      root.S.ui.dirty = true;
      root.scheduleCompile && root.scheduleCompile(260);
    }
    function load() {
      if (!root.S.doc && opts.value == null) return;
      root.CommandZh.load(input, opts.value != null ? String(opts.value) : String(root.S.doc.rgl || ''));

      resetHistory();
      activeLine = 0;
      refresh();
      if (opts.onLoaded) opts.onLoaded(input.value);
    }
    function setActive(n) {
      n = Math.max(0, Number(n) || 0);
      if (n === activeLine) return;
      activeLine = n;
      if (opts.onLine) opts.onLine(n);
      gutter.querySelectorAll('.ln').forEach((g) => g.classList.toggle('active', +g.dataset.line === n));
    }
    function updateActiveLine() {
      const n = input.value.slice(0, input.selectionStart).split('\n').length;
      setActive(n);
    }
    function insert(snippet, cpos, forceLine) {
      if (readOnly) return;
      snapshot();
      const s = input.selectionStart, e = input.selectionEnd;
      let next = input.value.slice(0, s) + snippet + input.value.slice(e);
      let caret = s + (cpos == null ? snippet.length : cpos);
      if (forceLine) { // 官方 force_line：整行替换
        const ls = input.value.lastIndexOf('\n', s - 1) + 1;
        const le = input.value.indexOf('\n', s);
        next = input.value.slice(0, ls) + snippet + (le < 0 ? '' : input.value.slice(le));
        caret = ls + snippet.length;
      }
      const start = next.lastIndexOf('\n',caret-1)+1, row=next.slice(start).split('\n',1)[0];
      const view = root.CommandZh.show(root.CommandZh.read(row));
      caret=start+root.CommandZh.locate(row,view,caret-start);
      input.value=next.slice(0,start)+view+next.slice(start+row.length);
      input.focus();
      input.setSelectionRange(caret, caret);
      commit(); refresh(); closePopup(); updateActiveLine();
    }
    function openPopup(ctx) {
      let items = menuItems(ctx).filter(Boolean);
      const mode=document.documentElement.dataset.mediaMenu;
      if(['group','label'].includes(mode)&&['background','animation','bubble','audio','audio|tx_met','bgm','chatwindow'].includes(ctx.type)){
        const colors=new Map(mediaDefs().map(m=>[m.name,m.color])),groups=new Map(),other=[];
        for(const it of items){
          if(!colors.has(it.label)||it.act||it.force){other.push(it);continue;}
          const color=colors.get(it.label);
          if(!groups.has(color))groups.set(color,[]);
          groups.get(color).push(it);
        }
        const labels={Lavender:'薰衣草紫',Violet:'紫罗兰',Rose:'玫瑰红',Mango:'芒果黄',Caribbean:'海蓝',Tan:'棕黄',Forest:'森林绿',Orange:'橙色',Yellow:'黄色',Green:'绿色',Blue:'蓝色',Purple:'紫色',Magenta:'品红',Red:'红色'};
        const base=[...other];
        for(const [k,list] of groups)base.push({label:(Object.hasOwn(labels,k)?labels[k]:k)+' · '+list.length+' 项 ›',group:list});
        if(mode==='label'){
          items=items.map(it=>{
            if(!colors.has(it.label)||it.act||it.force)return it;
            const k=colors.get(it.label);
            return {...it,label:it.label+' · '+(Object.hasOwn(labels,k)?labels[k]:k)};
          });
        }else items=base;
      }
      function paint(options){
      items=options;
      if (!items.length) { closePopup(); return; }
      popup.innerHTML = items.map((it, i) => {
        if (it.header) return `<div class="rgl-head">${esc(it.header)}</div>`;
        if (it.seponly) return '<div class="rgl-sep"></div>';
        const cls = it.disabled ? 'disabled' : '';
        return `<button data-i="${i}" class="${cls}" ${it.disabled ? 'disabled' : ''}>${esc(it.label)}</button>${it.sep ? '<div class="rgl-sep"></div>' : ''}`;
      }).join('');
      popup.hidden = false;
      const rect = caretRect(input);
      popup.style.left = Math.min(rect.x, window.innerWidth - 300) + 'px';
      popup.style.top = Math.min(rect.y + 20, window.innerHeight - 420) + 'px';
      popup.querySelectorAll('button[data-i]').forEach((b) => {
        b.onclick = (ev) => {
          ev.preventDefault();
          const it = items[+b.dataset.i];
          if (!it || it.disabled) return;
          if(it.group){const parent=items;paint([{label:'‹ 全部标签',back:parent},...it.group]);popup.scrollTop=0;popup.querySelector('button')?.focus();return;}
          if(it.back){paint(it.back);popup.scrollTop=0;popup.querySelector('button')?.focus();return;}
          if (it.act) { runAct(it.act); return; }
          insert(it.snippet, it.cpos, it.force);
        };
      });
      popup.onkeydown = (ev) => {
        const btns = Array.from(popup.querySelectorAll('button[data-i]')).filter((b) => !b.disabled);
        if (!btns.length) return;
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault();
          let idx = btns.indexOf(document.activeElement);
          idx = ev.key === 'ArrowDown' ? (idx + 1) % btns.length : (idx <= 0 ? btns.length - 1 : idx - 1);
          btns[idx].focus();
        } else if (ev.key === 'Enter') {
          ev.preventDefault();
          (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.i != null ? document.activeElement : btns[0]).click();
        } else if (ev.key === 'Escape') { ev.preventDefault(); closePopup(); input.focus(); }
      };
      }
      paint(items);
    }
    function closePopup() { popup.hidden = true; }
    async function runAct(act) {
      closePopup();
      if (act === 'customAb') {
        const v = await MW.native.prompt('自定义切换效果名（插入 <名字=>）', '', '自定义效果');
        if (v) insert('<' + v + '=>', v.length + 2);
      } else if (act === 'importSE' || act === 'importBGM') {
        const v = await MW.native.prompt(act === 'importBGM' ? '背景音乐文件完整路径' : '音效文件完整路径（插入 {路径}）', '', '音效路径');
        if (v) insert(act === 'importBGM' ? v : '{' + v + '}', act === 'importBGM' ? v.length : v.length + 2);
      } else if (act === 'colorPicker') {
        const inp = document.createElement('input'); inp.type = 'color'; inp.value = '#ffffff';
        inp.style.cssText = 'position:fixed;left:-100px;top:0';
        document.body.appendChild(inp);
        inp.addEventListener('input', () => {
          const hex = '#' + inp.value.replace('#', '').toUpperCase();
          insert(hex, hex.length + 1);
          inp.remove();
        });
        inp.click();
        setTimeout(() => inp.remove(), 15000);
      }
    }
    function tryTab() {
      if (readOnly) return false;
      const s = input.selectionStart;
      const up = input.value.slice(0, s);
      const rowStart = up.lastIndexOf('\n') + 1;
      const lineUp = up.slice(rowStart);
      const lineDown = input.value.slice(s, input.value.indexOf('\n', s) < 0 ? input.value.length : input.value.indexOf('\n', s));
      const row=lineUp+lineDown, source=root.CommandZh.read(row);
      const pos=root.CommandZh.locate(row,source,lineUp.length);
      const ctx = contextOf(source.slice(0,pos), source.slice(pos));
      if (ctx) { openPopup(ctx); return true; }
      closePopup();
      return false;
    }
    function caretRect(ta) {
      const mirror = document.createElement('div');
      const cs = getComputedStyle(ta);
      mirror.style.cssText = `position:absolute;visibility:hidden;white-space:pre-wrap;word-wrap:break-word;font:${cs.font};line-height:${cs.lineHeight};padding:${cs.padding};letter-spacing:${cs.letterSpacing}`;
      mirror.textContent = ta.value.slice(0, ta.selectionStart);
      document.body.appendChild(mirror);
      const span = document.createElement('span'); span.textContent = '.'; mirror.appendChild(span);
      const r = span.getBoundingClientRect(), base = ta.getBoundingClientRect();
      const x = base.left + (r.left - mirror.getBoundingClientRect().left) - ta.scrollLeft;
      const y = base.top + (r.top - mirror.getBoundingClientRect().top) - ta.scrollTop;
      mirror.remove();
      return { x: Math.max(8, x), y: Math.max(8, y) };
    }
    function selectLine(n) {
      const lines = input.value.split('\n');
      const idx = Math.max(0, Math.min(lines.length - 1, n - 1));
      let pos = 0; for (let i = 0; i < idx; i++) pos += lines[i].length + 1;
      input.focus(); input.setSelectionRange(pos, pos + lines[idx].length);
      activeLine = idx + 1;
      gutter.querySelectorAll('.ln').forEach((g) => g.classList.toggle('active', +g.dataset.line === idx + 1));
      const gl = gutter.querySelector(`.ln[data-line="${idx + 1}"]`); if (gl) gl.scrollIntoView({ block: 'nearest' });
      if (opts.onLine) opts.onLine(idx + 1);
    }
    function moveLine(dir) {
      if (readOnly) return;
      snapshot();
      const ls = input.selectionStart;
      const rowStart = input.value.lastIndexOf('\n', ls - 1) + 1;
      const rowEndRaw = input.value.indexOf('\n', ls);
      const rowEnd = rowEndRaw < 0 ? input.value.length : rowEndRaw;
      if (dir < 0 && rowStart === 0) return;
      if (dir > 0 && rowEnd >= input.value.length) return;
      const otherStart = dir < 0 ? input.value.lastIndexOf('\n', rowStart - 2) + 1 : rowEnd + 1;
      const otherEndRaw = dir < 0 ? rowStart - 1 : input.value.indexOf('\n', otherStart);
      const otherEnd = otherEndRaw < 0 ? input.value.length : otherEndRaw;
      const block = input.value.slice(rowStart, rowEnd), other = input.value.slice(otherStart, otherEnd);
      const first = dir < 0 ? other + '\n' + block : block + '\n' + other;
      input.value = input.value.slice(0, dir < 0 ? otherStart : rowStart) + first + input.value.slice(dir < 0 ? rowEnd : otherEnd);
      const col = ls - rowStart;
      const caret = dir < 0 ? otherStart + other.length + 1 + col : rowStart + block.length + 1 + col;
      input.setSelectionRange(caret, caret); commit(); refresh(); updateActiveLine();
    }
    const SAY_RE = /^(\[[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\ \.\,\(\)]+\]([<〈][^>〉]+[>〉])?:)([^\\"])+$/;
    function splitLine() {
      if (readOnly) return false;
      const s = input.selectionStart;
      const lineStart = input.value.lastIndexOf('\n', s - 1) + 1;
      const lineEndRaw = input.value.indexOf('\n', s);
      const lineEnd = lineEndRaw < 0 ? input.value.length : lineEndRaw;
      const line = input.value.slice(lineStart, lineEnd);
      const m = line.match(SAY_RE);
      if (!m) return false;
      snapshot();
      const ins = '\n' + m[1];
      input.value = input.value.slice(0, s) + ins + input.value.slice(s);
      let caret = s + ins.length;
      // 官方 preference.auto_periods（默认关闭）：上游末尾是文字/逗号时补句号
      const auto = (() => { try { return localStorage.getItem('mw.auto_periods') === '1'; } catch (e) { return false; } })();
      if (auto && s > lineStart) {
        const prev = input.value[s - 1];
        if (/[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]$/.test(prev)) {
          input.value = input.value.slice(0, s) + '。' + input.value.slice(s);
          caret += 1;
        } else if (/[,，;；]$/.test(prev)) {
          input.value = input.value.slice(0, s - 1) + '。' + input.value.slice(s);
        }
      }
      input.setSelectionRange(caret, caret);
      commit(); refresh(); updateActiveLine(); return true;
    }
    function allHits() {
      hits = lineRanges() || [];
      hitCur = hits.length ? 0 : -1;
    }
    function findText(q, regex, from) {
      const val = input.value;
      if (!q) return null;
      try {
        if (regex) {
          const re = new RegExp(q, 'g'); re.lastIndex = from;
          let m = re.exec(val);
          if (!m) { re.lastIndex = 0; m = re.exec(val); }
          return m ? { i: m.index, len: m[0].length, text: m[0] } : null;
        }
        let i = val.indexOf(q, from);
        if (i < 0) i = val.indexOf(q);
        return i < 0 ? null : { i, len: q.length, text: q };
      } catch (e) { root.toast && root.toast('正则表达式无效'); return null; }
    }
    function syncSearch() {
      searchQ = document.querySelector('#rglFindQ').value;
      searchRe = document.querySelector('#rglRegex').checked;
      allHits();
      refresh();
    }
    function doFind(back) {
      syncSearch();
      if (!searchQ) return false;
      const from = back ? 0 : input.selectionEnd;
      let hit = null;
      if (back) {
        const val = input.value;
        const idx = val.lastIndexOf(searchQ, Math.max(0, input.selectionStart - 1));
        hit = idx < 0 ? findText(searchQ, searchRe, 0) : { i: idx, len: searchQ.length };
      } else hit = findText(searchQ, searchRe, from);
      if (hit) {
        const focused = document.activeElement;
        const keepFind = focused && focused.id === 'rglFindQ';
        input.setSelectionRange(hit.i, hit.i + hit.len);
        if (!keepFind) input.focus();
        // 让当前命中高亮；不要用 selectLine（会覆盖命中选区）
        hitCur = hits.findIndex((r) => r.start === hit.i);
        setActive(input.value.slice(0, hit.i).split('\n').length);
        refresh();
        if (keepFind) focused.focus();
        const gl = gutter.querySelector('.ln.active'); if (gl) gl.scrollIntoView({ block: 'nearest' });
        return true;
      }
      root.toast && root.toast('没有找到匹配');
      refresh(); return false;
    }
    function replaceOne(all) {
      if (readOnly) return;
      syncSearch();
      const q = document.querySelector('#rglFindQ').value;
      const r = document.querySelector('#rglFindR').value.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      if (!q) return;
      snapshot();
      let val = input.value;
      if (all) {
        let count = 0;
        try {
          if (searchRe) {
            val = val.replace(new RegExp(q, 'g'), (...args) => { count++; return r; });
          } else {
            const parts = val.split(q); count = parts.length - 1; val = parts.join(r);
          }
        } catch (e) { root.toast && root.toast('正则表达式无效'); return; }
        input.value = val; commit(); refresh();
        root.toast && root.toast(`已替换 ${count} 处`);
      } else {
        // 官方 replace() 每次从文首找第一处；若当前选区正好是匹配，就替换当前选区
        const selStart = input.selectionStart, selEnd = input.selectionEnd;
        const selText = input.value.slice(selStart, selEnd);
        let hit = null;
        if (selText && (searchRe ? (() => { try { return new RegExp('^(?:' + q + ')$').test(selText); } catch (e) { return false; } })() : selText === q)) {
          hit = { i: selStart, len: selEnd - selStart, text: selText };
        } else {
          hit = findText(q, searchRe, 0);
        }
        if (!hit) { root.toast && root.toast('没有找到匹配'); return; }
        let rep = r;
        if (searchRe) {
          try {
            const m = new RegExp(q).exec(hit.text);
            rep = r.replace(/\$(\d+)/g, (_, d) => (m && m[+d] != null ? m[+d] : ''));
          } catch (e) { /* keep literal */ }
        }
        input.value = val.slice(0, hit.i) + rep + val.slice(hit.i + hit.len);
        input.setSelectionRange(hit.i + rep.length, hit.i + rep.length);
        commit(); refresh();
      }
    }
    function openFind() {
      const sel = input.value.slice(input.selectionStart, input.selectionEnd);
      if (sel && sel.indexOf('\n') < 0) document.querySelector('#rglFindQ').value = sel;
      findbar.hidden = false;
      const q = document.querySelector('#rglFindQ');
      q.focus(); q.select();
    }
    function closeFind() { findbar.hidden = true; searchQ = ''; hits = []; hitCur = -1; refresh(); input.focus(); }

    // 官方 RGLRightClick：12 项菜单
    let ctxMenu = document.querySelector('#rglCtxMenu');
    if (!ctxMenu) {
      ctxMenu = document.createElement('div');
      ctxMenu.className = 'rgl-popup rgl-ctx'; ctxMenu.id = 'rglCtxMenu'; ctxMenu.hidden = true;
      document.body.appendChild(ctxMenu);
    }
    const CTX_ITEMS = [
      ['复制', 'Ctrl+C', () => { input.focus(); document.execCommand('copy'); }],
      ['粘贴', 'Ctrl+V', async () => { try { const t = await navigator.clipboard.readText(); if (t) { snapshot(); const s = input.selectionStart, e = input.selectionEnd; input.value = input.value.slice(0, s) + t + input.value.slice(e); input.setSelectionRange(s + t.length, s + t.length); commit(); refresh(); } } catch (err) { root.toast && root.toast('浏览器不允许直接读取剪贴板，请按 Ctrl+V', 'warn'); } }],
      ['剪切', 'Ctrl+X', () => { input.focus(); document.execCommand('cut'); setTimeout(() => { commit(); refresh(); }, 0); }],
      ['全选', 'Ctrl+A', () => { input.focus(); input.select(); }], ['—'],
      ['撤回', 'Ctrl+Z', () => applyHistory(-1)], ['重做', 'Ctrl+Y', () => applyHistory(1)], ['—'],
      ['上移', 'Alt+↑', () => moveLine(-1)], ['下移', 'Alt+↓', () => moveLine(1)],
      ['拆分', 'Alt+回车', () => splitLine()], ['—'],
      ['保存', 'Ctrl+S', () => root.saveProject && root.saveProject()],
      ['刷新', 'Ctrl+R', () => { load(); root.toast && root.toast('已从项目重新载入剧本'); }],
      ['查找替换', 'Ctrl+F', () => openFind()],
    ];
    function lineAtMouseEvent(e) {
      const lines = input.value.split('\n');
      if (!e || typeof e.clientY !== 'number') return activeLine || 1;
      const rect = input.getBoundingClientRect();
      const cs = getComputedStyle(hl);
      const padTop = parseFloat(cs.paddingTop) || 8;
      const lh = parseFloat(cs.lineHeight) || 20;
      const relY = e.clientY - rect.top + input.scrollTop - padTop;
      return Math.max(1, Math.min(lines.length, Math.floor(relY / lh) + 1));
    }
    let ctxLine = 0, ctxRedrawRAF = 0;
    function drawCtxPreview() {
      if (ctxMenu.hidden || !ctxLine || !root.Stage?.resolveLineFrame) return;
      const cv = ctxMenu.querySelector('canvas.lp-canvas');
      if (!cv) return;
      const info = root.Stage.resolveLineFrame(ctxLine);
      root.Stage.renderFrame(cv, info.frame);
    }
    function openCtx(e) {
      e.preventDefault();
      ctxLine = lineAtMouseEvent(e);
      if (input.selectionStart === input.selectionEnd) {
        setActive(ctxLine);
      }
      const info = root.Stage?.resolveLineFrame ? root.Stage.resolveLineFrame(ctxLine) : { seg: null, frame: 0, exact: false };
      const fps = root.S?.tl?.fps || 30;
      const timeMeta = info.seg
        ? `${info.exact ? '' : `延续第 ${info.seg.line} 行 · `}帧 ${Math.round(info.frame)} · ${root.fmtTime ? root.fmtTime(info.frame, fps) : ''}`
        : '暂无画面段';
      ctxMenu.innerHTML = `
        <div class="rgl-ctx-preview" role="button" tabindex="0" title="点击固定预览第 ${ctxLine} 行当帧画面">
          <canvas class="lp-canvas" width="288" height="162"></canvas>
          <div class="rgl-ctx-meta"><b>第 ${ctxLine} 行当帧画面</b><span>${esc(timeMeta)}</span></div>
        </div>
        <button data-ci="previewFrame">预览 / 定位到舞台<span>Alt+P</span></button>
        <div class="rgl-sep"></div>
        ${CTX_ITEMS.map((it) => it[0] === '—'
          ? '<div class="rgl-sep"></div>'
          : `<button data-ci="${CTX_ITEMS.indexOf(it)}">${esc(it[0])}<span>${esc(it[1])}</span></button>`).join('')}`;
      ctxMenu.hidden = false;
      drawCtxPreview();
      const mr = ctxMenu.getBoundingClientRect();
      ctxMenu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - mr.width - 8)) + 'px';
      ctxMenu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - mr.height - 8)) + 'px';
      const triggerPreview = (ev) => {
        ev.preventDefault();
        const line = ctxLine || activeLine || 1;
        ctxMenu.hidden = true;
        showLinePreview(e, line, { pinned: true });
      };
      ctxMenu.querySelector('.rgl-ctx-preview').onclick = triggerPreview;
      ctxMenu.querySelector('button[data-ci="previewFrame"]').onclick = triggerPreview;
      ctxMenu.querySelectorAll('button[data-ci]').forEach((b) => {
        if (b.dataset.ci === 'previewFrame') return;
        b.onclick = (ev) => { ev.preventDefault(); const fn = CTX_ITEMS[+b.dataset.ci][2]; if (fn) fn(); ctxMenu.hidden = true; };
      });
    }

    /* 行号/剧本右键当帧画面预览（复用 MW.Stage.showLinePreview） */
    let previewLineNo = 0;
    let previewPinned = false;
    function clearPreviewGutter() {
      previewPinned = false;
      previewLineNo = 0;
      gutter.querySelectorAll('.ln').forEach((g) => g.classList.remove('preview'));
    }
    function showLinePreview(e, n, opts = {}) {
      previewLineNo = n;
      previewPinned = opts.pinned !== false;
      gutter.querySelectorAll('.ln').forEach((g) => g.classList.toggle('preview', +g.dataset.line === n));
      if (root.Stage?.showLinePreview) {
        root.Stage.showLinePreview(n, {
          x: (e?.clientX ?? 220) + 14,
          y: (e?.clientY ?? 120) + 12,
          pinned: previewPinned,
          onClose: clearPreviewGutter,
        });
      }
    }
    function hideLinePreview(force) {
      if (previewPinned && !force) return;
      root.Stage?.hideLinePreview?.();
      clearPreviewGutter();
    }

    input.addEventListener('input', (e) => { if (!e.isComposing) { scheduleHistory(); commit(); } refresh(); updateActiveLine(); });
    input.addEventListener('compositionend', () => { scheduleHistory(); commit(); refresh(); });
    input.addEventListener('scroll', syncScroll);
    input.addEventListener('keyup', updateActiveLine);
    input.addEventListener('click', () => { updateActiveLine(); closePopup(); ctxMenu.hidden = true; });
    input.addEventListener('contextmenu', openCtx);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode===229) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Tab' && !mod && !e.altKey) { e.preventDefault(); e.stopPropagation(); tryTab(); return; }
      // 补全菜单键盘导航
      if (!popup.hidden && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
        e.preventDefault(); e.stopPropagation();
        const btns = Array.from(popup.querySelectorAll('button[data-i]')).filter((b) => !b.disabled);
        if (!btns.length) return;
        let idx = btns.indexOf(document.activeElement);
        if (e.key === 'Enter') { (idx >= 0 ? btns[idx] : btns[0]).click(); return; }
        idx = e.key === 'ArrowDown' ? (idx + 1) % btns.length : (idx <= 0 ? btns.length - 1 : idx - 1);
        btns[idx].focus();
        return;
      }
      if (e.key === 'Escape') { if (!popup.hidden) { e.preventDefault(); e.stopPropagation(); closePopup(); } return; }
      if (mod && String(e.key).toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); openFind(); return; }
      if (mod && String(e.key).toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); snapshot(); applyHistory(-1); return; }
      if (mod && String(e.key).toLowerCase() === 'y') { e.preventDefault(); e.stopPropagation(); snapshot(); applyHistory(1); return; }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); moveLine(e.key === 'ArrowUp' ? -1 : 1); return; }
      if (e.altKey && e.key === 'Enter') { if (splitLine()) { e.preventDefault(); e.stopPropagation(); } return; }
      if (mod && String(e.key).toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); root.saveProject && root.saveProject(); return; }
      if (mod && String(e.key).toLowerCase() === 'r') { e.preventDefault(); e.stopPropagation(); load(); root.toast && root.toast('已从项目重新载入剧本'); return; }
      if (e.altKey && String(e.key).toLowerCase() === 'p') {
        e.preventDefault(); e.stopPropagation();
        const r = input.getBoundingClientRect();
        showLinePreview({ clientX: r.left + 40, clientY: r.top + 40 }, activeLine || 1, { pinned: true });
        return;
      }
      if (e.key === 'Decimal' || (e.key === '.' && e.location === 3)) { tryTab(); return; }
    });
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ract]');
      if (!b) return;
      const a = b.dataset.ract;
      if (a === 'tab') tryTab();
      else if (a === 'find') openFind();
      else if (a === 'findNext') doFind(false);
      else if (a === 'replace') replaceOne(false);
      else if (a === 'replaceAll') replaceOne(true);
      else if (a === 'findClose') closeFind();
      else if (a === 'save') root.saveProject && root.saveProject();
      else if (a === 'undo') applyHistory(-1);
      else if (a === 'redo') applyHistory(1);
      else if (a === 'preview') {
        // 普通模式没有独立播放窗；借用专业模式的舞台播放
        root.setMode && root.setMode('pro');
        setTimeout(() => { root.play && root.play(); root.toast && root.toast('已切到专业模式播放预览', 'ok', 1800); }, 220);
      }
      else if (a === 'dub') root.Dubbing.open();
      else if (a === 'synth') {
        // 用浏览器 SpeechSynthesis 朗读当前行；角色表里的语速/语调会生效
        const ln = (root.S && root.S.selection && root.S.selection.line) || 0;
        const p = root.parseLine ? root.parseLine(root.getLine(ln)) : null;
        if (!p || p.type !== 'dialog') return root.toast && root.toast('这一句不是台词，没有可朗读的正文', 'warn');
        if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return root.toast && root.toast('当前浏览器不支持语音朗读', 'warn');
        const sp = p.speakers?.[0]||{};
        if (!root.S.sound || !root.S.volume) return root.toast('请先在设置里打开声音、调高音量','warn');
        if (!root.Sound?.speakDialogue(p,true)) return root.toast('没有可用的语音，请检查系统语音设置','warn');
        root.toast && root.toast(`朗读：${sp.name || '旁白'} · ${MW.plain(p.text).slice(0, 20)}`, 'ok', 1500);
      }
      else if (a === 'exportpr') root.Dialogs.openExport('xml');
      else if (a === 'exportvideo') root.Dialogs.openExport('video');
      else if (a === 'asteriskAdd') addAsterisk();
      else if (a === 'asteriskDel') delAsterisk();
      else if (a === 'intelImport') { if (root.Dialogs && root.Dialogs.openImport) root.Dialogs.openImport(); }
    });
    gutter.addEventListener('click', (e) => {
      const ln = e.target.closest('.ln'); if (ln) selectLine(+ln.dataset.line);
    });
    gutter.addEventListener('dblclick', (e) => {
      const ln = e.target.closest('.ln'); if (!ln) return;
      showLinePreview(e, +ln.dataset.line, { pinned: true });
    });
    gutter.addEventListener('contextmenu', (e) => {
      const ln = e.target.closest('.ln'); if (!ln) return;
      e.preventDefault(); e.stopPropagation(); showLinePreview(e, +ln.dataset.line, { pinned: true });
    });
    gutter.addEventListener('mousemove', (e) => {
      if (previewPinned) return;
      const ln = e.target.closest('.ln');
      if (!ln || +ln.dataset.line !== previewLineNo) hideLinePreview(false);
    });
    gutter.addEventListener('mouseleave', () => hideLinePreview(false));

    // 查找条键盘：Enter 下一个，Shift+Enter 全部替换，Esc 关闭
    // 查找条按钮统一在这里处理（旧版 echo-normal 里还有一份重复绑定，已移除）
    findbar.onclick = (ev) => {
      const b = ev.target.closest('[data-ract]');
      if (!b) return;
      const a = b.dataset.ract;
      if (a === 'findNext') doFind(false);
      else if (a === 'replace') replaceOne(false);
      else if (a === 'replaceAll') replaceOne(true);
      else if (a === 'findClose') closeFind();
    };
    const fq = document.querySelector('#rglFindQ');
    const fr = document.querySelector('#rglFindR');
    [fq, fr].forEach((el) => {
      if (!el || el.dataset.bound) return;
      el.dataset.bound = '1';
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          if (ev.shiftKey) { document.querySelector('[data-ract="replaceAll"]').click(); }
          else doFind(false);
        } else if (ev.key === 'Escape') { ev.preventDefault(); closeFind(); }
      });
      el.addEventListener('input', () => { if (!findbar.hidden) syncSearch(); });
    });
    const rx = document.querySelector('#rglRegex');
    if (rx && !rx.dataset.bound) { rx.dataset.bound = '1'; rx.addEventListener('change', syncSearch); }

    // 官方星标：只给角色表 Voice != NA 的对话行加 {*}
    function addAsterisk() {
      snapshot();
      const lines = input.value.split('\n');
      let add = 0, miss = 0;
      const rows = charRows();
      const next = lines.map((line) => {
        const m = line.match(/^\[([^\]]+)\](?:[<〈][^>〉]+[>〉])?:(.*)$/);
        if (!m) return line;
        if (/\{[^}]*\*[^}]*\}/.test(line)) return line;
        const first = m[1].split(',')[0].trim();
        const parts = first.split('.');
        const name = parts[0], sub = parts[1] || 'default';
        const row = rows.find((r) => r.Name === name && r.Subtype === sub) || rows.find((r) => r.Name === name);
        if (!row) { miss++; return line; }
        if (String(row.Voice || 'NA') === 'NA') return line;
        add++;
        return line + '{*}';
      });
      input.value = next.join('\n');
      commit(); refresh();
      root.toast && root.toast(add ? `添加语音合成标记 ${add} 个${miss ? `；${miss} 行角色未定义` : ''}` : '没有可添加标记的角色', add ? 'ok' : 'warn');
    }
    function delAsterisk() {
      snapshot();
      let n = 0;
      input.value = input.value.replace(/\{\*\}/g, () => { n++; return ''; }).replace(/\{\*;[^}]*\}/g, () => { n++; return ''; });
      commit(); refresh();
      root.toast && root.toast(n ? `移除星标 ${n} 个` : '没有找到星标', n ? 'ok' : 'warn');
    }

    let currentErrors = [];
    editor = {
      el: host, input, refresh, load, selectLine, tryTab, insert,
      getValue: () => input.value,
      focus: () => input.focus(),
      setDiagnostics: (errors) => {
        currentErrors = (errors || []).map((e) => Number(e.line)).filter((n) => n > 0);
        refresh();
      },
      setLine: (n) => {
        activeLine = Math.max(0, Number(n) || 0); refresh();
        const lh = gutter.querySelector('.ln')?.offsetHeight || 20;
        const pos = activeLine>1 ? input.value.split('\n').slice(0,activeLine-1).join('\n').length+1 : 0;
        input.setSelectionRange(pos,pos); input.scrollTop=Math.max(0,(activeLine-5)*lh);syncScroll();
        const gl = gutter.querySelector(`.ln[data-line="${activeLine}"]`);
        if (gl) { gl.classList.add('flash'); setTimeout(() => gl.classList.remove('flash'), 650); }
      },
      getLine: () => activeLine,
      destroy: () => { languageOff(); unsubscribe?.(); assetOff?.(); clearTimeout(histTimer); cancelAnimationFrame(ctxRedrawRAF); hideLinePreview(true); try { host.innerHTML = ''; } catch (e) {} },
      handleKey: (e) => {
        const mod = e.ctrlKey || e.metaKey;
        const k = String(e.key || '').toLowerCase();
        if (e.key === 'Tab' && !mod && !e.altKey && !e.shiftKey) { e.preventDefault(); tryTab(); return true; }
        if (e.key === 'Escape') { closePopup(); return false; }
        if (mod && k === 'f') { e.preventDefault(); openFind(); return true; }
        if (mod && k === 'g') {
          e.preventDefault();
          const total = input.value.split('\n').length;
          MW.native.prompt(`跳转到第几行（1 ~ ${total}）：`, String(activeLine || 1), '跳转行').then((ans) => {
            if (ans == null) return;
            const target = Math.min(total, Math.max(1, parseInt(ans, 10) || 0));
            if (target > 0) { editor.setLine(target); selectLine(target); input.focus(); }
          });
          return true;
        }
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); moveLine(e.key === 'ArrowUp' ? -1 : 1); return true; }
        if (e.altKey && e.key === 'Enter') { if (splitLine()) { e.preventDefault(); return true; } return false; }
        return false;
      },
    };
    const languageOff = root.on('command-language', () => {
      if (!host.isConnected) return;
      closePopup();
      root.CommandZh.switchInput(input,readOnly?String(opts.value):root.S.doc.rgl);
      hist=hist.map(v=>root.CommandZh.showScript(root.CommandZh.readScript(v)));
      lastSnap=hist[hpos]; refresh(); syncScroll();
    });
    const assetOff = root.on('asset-loaded', () => {
      if (!ctxMenu.hidden && !ctxRedrawRAF) {
        ctxRedrawRAF = requestAnimationFrame(() => { ctxRedrawRAF = 0; drawCtxPreview(); });
      }
    });
    const unsubscribe = root.on('doc', () => { if (host.offsetParent && document.activeElement !== input && !readOnly) load(); });
    load();
    return editor;
  }

  root.RGLEditor = {
    mount,
    highlightLine,
    contextOf,
    menuItems,
    charNames,
    subTypes,
    customCols,
    mediaNames,
    getInstance: () => editor,
    SNIPPETS: S,
    debugMenu: (type) => {
      const ed = editor; if (!ed) return false;
      const items = menuItems({ type });
      if (!items.length) return false;
      const popup = document.querySelector('#rglPopup');
      if (!popup) return false;
      popup.innerHTML = items.map((it, i) => it.header ? `<div class="rgl-head">${esc(it.header)}</div>`
        : it.seponly ? '<div class="rgl-sep"></div>'
          : `<button data-i="${i}">${esc(it.label)}</button>${it.sep ? '<div class="rgl-sep"></div>' : ''}`).join('');
      popup.hidden = false;
      popup.style.left = '260px'; popup.style.top = '180px';
      return true;
    },
  };
})();