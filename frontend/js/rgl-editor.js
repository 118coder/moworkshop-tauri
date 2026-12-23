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
      ['切换背景', '<background>:', 13], ['AVG 分段', '# mw-fragment', 13], ['常驻立绘', '<animation>:()', 13],
      ['常驻气泡', '<bubble>:', 9], ['背景音乐', '<BGM>:', 6, 'sep'],
      ['设置', '<set:>:', 5], ['修改角色表', '<table:>:', 7],
      ['移动媒体', '<move:>:', 6], ['清空聊天窗', '<clear>:', 8, 'sep'],
      ['血量动画', '<hitpoint>:(描述,10,10,5)', 14],
      ['骰子动画', '<dice>:(描述,100,50,75),(描述,100,50,25)', 10, 'sep'],
      ['互动', '<interactive:>:', 13, 'sep'],
      ['全局变声', '<全局:音效魔术=>', 9],
      ['自定义音效预设', '<音效预设:夜巡=机器人 强度=75 音高=-3 回声=20>', 8],
      ['节奏音', '<全局:节奏音=>', 8],
      ['特效', '<fx:', 4, 'sep'],
      ['演出段', '<perf>:', 7],
      ['定时', '<at>:', 5], ['演出模板', '<compose>:', 10],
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
      ['动画曲线', 'formula', 9, 'sep'],
      ['对话模式', 'dialog_mode', 13], ['互动模式', 'interactive_mode', 18],
      ['左侧镜像', 'mirror_left', 13], ['右侧镜像', 'mirror_right', 14], ['主角侧', 'major_side', 12],
      ['主角角色', 'host_char', 11], ['互动主角', 'interactive_host', 18],
      ['弱化方式', 'weaken_type', 13], ['互动弱化', 'interactive_weaken', 20], ['弱化速度', 'weaken_rate', 13],
      ['入场时长', 'portrait_in', 13], ['退场时长', 'portrait_out', 14], ['入场距离', 'portrait_dist', 15],
      ['同场席位制', 'seat_system', 13],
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

  /* ============ Tab 补全统一说明字典（已抽离至 js/domain/command-docs.js） ============ */
  const COMMAND_DOCS = (MW.CommandDocs && MW.CommandDocs.COMMAND_DOCS) || {};
  const docForItem = (ctx, it) => (MW.CommandDocs && MW.CommandDocs.docForItem ? MW.CommandDocs.docForItem(ctx, it) : null);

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
    if(/^\[[^\]]+\](?:<[^<>]+>)*$/.test(up)&&/^(?:<[^<>]+>)*\\?[:：]/.test(D)&&!/<音效魔术\s*[=＝]/.test(up+D.split(/[:：]/)[0]))return {type:'dialogHeader',visual:!/<(?!节奏音[=＝])/.test(up+D.split(/[:：]/)[0])};
    if(up.startsWith('['))up=root.SoundMagic.visual(up);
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
    if (up === '<interactive:' && D.slice(0, 2) === '>:') return { type: 'interactive' };
    {
      // 互动新语法：<interactive:turn>: 先选 开/关/设置；<interactive:turn:settings>: 走 键→值→下一个键。
      // 旧写法 <interactive:turn>:major=... 仍可直接 Tab；<interactive:settings>: 选同场单/双席制。
      const im = up.match(/^<interactive:([\w-]+)(?::([\w-]+))?>:(.*)$/);
      if (im && D === '') {
        const mode = im[1].toLowerCase(), action = (im[2] || '').toLowerCase(), rest = im[3];
        if (mode === 'settings') {
          if (action || rest) return null;
          return { type: 'interactive_system', mode };
        }
        const paramsCtx = (m) => {
          if (rest === '') return { type: 'interactive_params', mode: m };
          const pieces = rest.split(','), last = pieces[pieces.length - 1], eq = last.indexOf('=');
          if (eq < 0) return null;  // 正在手打键名，不打扰
          if (eq === last.length - 1) return { type: 'interactive_value', mode: m, key: last.slice(0, eq) };
          return { type: 'interactive_next', mode: m, used: pieces.map((x) => x.split('=')[0]) };
        };
        if (!action) {
          if (rest === '') {
            if (['mirror', 'flip', 'clear', 'exit', 'off', 'normal'].includes(mode)) return { type: 'interactive_params', mode };
            return { type: 'interactive_actions', mode };
          }
          return paramsCtx(mode);
        }
        if (action === 'settings') return paramsCtx(mode);
      }
    }
    {
      // 演出段：<perf>: 选 start/end/stop → 自动补逗号选参数 → 选值 → 继续下一个参数。
      const m = /^<perf>:(.*)$/u.exec(up);
      if (m && D === '') {
        const tag = 'perf', rest = m[1], pieces = rest.split(/[,，]/), last = pieces[pieces.length - 1];
        const exts = (root.S?.perfCatalog?.effects || []).filter((e) => e && e.tag === tag);
        const validKind = (k) => exts.some((e) => e.kind === k);
        if (!rest) return { type: 'ext_kind', tag };
        const kind = pieces[0].trim();
        if (!validKind(kind)) return null;
        if (pieces.length === 1) return { type: 'ext_param', tag, kind, used: [], leadComma: true };
        if (!last.trim()) {
          const used = pieces.slice(1, -1).map((x) => x.split(/[=＝]/)[0].trim()).filter(Boolean);
          return { type: 'ext_param', tag, kind, used, leadComma: false };
        }
        const eq = last.indexOf('=');
        if (eq < 0) {
          if (last.trim() === '') return { type: 'ext_param', tag, kind, used: pieces.slice(1, -1).map((x) => x.split(/[=＝]/)[0].trim()).filter(Boolean), leadComma: false };
          return null;
        }
        if (eq === last.length - 1) return { type: 'ext_value', tag, kind, key: last.slice(0, eq).trim() };
        const used = pieces.slice(1).map((x) => x.split(/[=＝]/)[0].trim()).filter(Boolean);
        return { type: 'ext_next', tag, kind, used };
      }
    }
    {
      // 定时：<at>:时间=(开始,结束),轨道=1；显示为 <定时>:时间=(30,70),轨道=1。
      const atm = /^<(?:at|定时)>:(.*)$/u.exec(up);
      if (atm && D === '') {
        const body = atm[1] || '';
        const S = root.ShowSyntax;
        const tokens = S ? S.splitTop(body, ',，').map((t) => t.trim()).filter(Boolean) : [];
        const last = tokens.at(-1) || '';
        const eq = S?.splitEq(last);
        const keyOf = (raw) => {
          const k = String(raw || '').trim();
          if (k === '轨道' || k === 'track') return 'track';
          if (k === '时长' || k === 'duration' || k === '持续帧数' || k === 'hold') return 'duration';
          return k;
        };
        if (eq && eq[1] === '') return { type: 'at_value', key: keyOf(eq[0]) };
        const hasTime = tokens.some((t) => /^(?:time|时间)\s*[=＝]/u.test(t));
        const hasDuration = tokens.some((t) => /^(?:duration|hold|时长|持续帧数)\s*[=＝]/u.test(t) || /^\d+$/.test(t));
        if (!tokens.length || (!(hasTime || hasDuration) && !/[,，]\s*$/.test(body))) return { type: 'at_time', prefixComma: tokens.length > 0 };
        return { type: 'at_extra', used: tokens.map((t) => (S?.splitEq(t) || [t])[0].trim()), hasTime, hasDuration };
      }
    }
    {
      // 统一特效动作：<fx:目录动作编号=目标>:time=(开始,结束),参数=(起始,结束),参数=值
      // 例如 <特效:闪白=背景>:(0,24),(0.9,0.9),颜色=#fff8ea；一路 Tab 补齐整条演出。
      if (/^<(?:fx|特效):$/u.test(up) && D === '') return { type: 'fx_kind' };
      const sh = /^<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_.-]+)$/u.exec(up);
      if (sh && D === '') return { type: 'show_target', defId: sh[1] };
      const shb = /^<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_.-]+)(?:[=＝]([^<>:：]*))?>:(.*)$/u.exec(up);
      if (shb && D === '') {
        const def = root.ShowSyntax?.find(shb[1]);
        if (!def) return null;
        const body = shb[3] || '';
        const state = root.ShowSyntax.bodyState(def, body);
        const prefixComma = body.trim() !== '' && !/[,，]\s*$/.test(body);
        if (state.stage === 'time') return { type: 'show_time', defId: shb[1], prefixComma };
        if (state.stage === 'value') return { type: 'show_value', defId: shb[1], prefixComma };
        if (state.stage === 'extra') return { type: 'show_extra', defId: shb[1], used: state.used || [], prefixComma };
        if (state.stage === 'extra_value') return { type: 'show_extra_value', defId: shb[1], key: state.key };
        return null;
      }
    }
    {
      // 全局声音指令：指令全部中文/英文/各语言在 CommandZh.read 后都会落到这里的简中写法。
      // 行尾还没补 `>` 时也能出补全（选完自动补上并停在 `>` 前，继续 Tab 设参数）。
      const openPool = (text) => /(?:^|\s)随机打字音\s*[（(][^）)]*$/.test(text);
      const soundTag = (label) => {
        const re = new RegExp('^<全局\\s*[:：]\\s*' + label + '\\s*[=＝]\\s*([\\s\\S]*)$', 'u');
        const m = re.exec(up);
        if (!m || /[>〉]/.test(m[1])) return null;
        if (D === '') return { inside: m[1], close: true };
        if (D[0] === '>' || D[0] === '〉') return { inside: m[1], close: false };
        if ((D[0] === ')' || D[0] === '）') && openPool(m[1])) return { inside: m[1], close: false };
        return null;
      };
      // 注释型 `# 节奏音:` / `# 音效魔术:` 与对话头行内 `<节奏音=...>` 也支持同一套补全。
      const commentSound = (label) => {
        const re = new RegExp('^#\\s*' + label + '\\s*[:：]\\s*([\\s\\S]*)$', 'u');
        const m = re.exec(up);
        if (!m) return null;
        if (D === '') return { inside: m[1], close: false };
        if ((D[0] === ')' || D[0] === '）') && openPool(m[1])) return { inside: m[1], close: false };
        return null;
      };
      const inlineSound = (label) => {
        const re = new RegExp('^\\[[^\\]]+\\](?:<[^<>]+>)*<' + label + '\\s*[=＝]\\s*([\\s\\S]*)$', 'u');
        const m = re.exec(up);
        if (!m || /[>〉]/.test(m[1])) return null;
        if (D === '') return { inside: m[1], close: true };
        if (D[0] === '>' || D[0] === '〉') return { inside: m[1], close: false };
        if ((D[0] === ')' || D[0] === '）') && openPool(m[1])) return { inside: m[1], close: false };
        return null;
      };
      const sm = root.SoundMagic;
      const sfx = soundTag('音效魔术') || commentSound('音效魔术') || inlineSound('音效魔术');
      if (sfx) {
        const { inside, close } = sfx;
        if (!inside) return { type: 'sound_fx', close };
        const km = /(?:^|\s)(强度|音高|回声|句数)\s*[=＝]\s*$/u.exec(inside);
        if (km) return { type: 'sound_fx_value', key: km[1], inside, close };
        const nm = /^\s*("(?:[^"\\]|\\.)*"|[^\s,，"]+)([\s\S]*)$/u.exec(inside);
        if (!nm) return null;
        let name = nm[1];
        if (name.startsWith('"')) { try { name = JSON.parse(name); } catch { return null; } }
        if (!name) return null;
        if (name === '关闭' || name === '原声' || name === '原聲') return null;
        const defs = sm?.definitions ? sm.definitions(root.S.doc?.rgl || '') : new Map();
        const valid = (sm?.presets && Object.hasOwn(sm.presets, name)) || defs.has(name) || sm?.combos?.has(name) ||
          !!sm?.parse?.('# 音效魔术:' + (sm.quote ? sm.quote(name) : name));
        if (!valid) return null;
        const tail = nm[2].trim();
        const tokens = tail ? tail.split(/\s+/) : [];
        if (tokens.some((t) => !/^(?:强度|音高|回声|句数)\s*[=＝]\s*\S+$/u.test(t))) return null;
        return { type: 'sound_fx_next', used: tokens.map((t) => t.split(/[=＝]/)[0]), inside, close };
      }
      const beat = soundTag('节奏音') || commentSound('节奏音') || inlineSound('节奏音');
      if (beat) {
        const { inside, close } = beat;
        if (!inside) return { type: 'sound_beat', close };
        const poolOpen = /^随机打字音\s*[（(]([^）)]*)$/u.exec(inside);
        if (poolOpen) {
          const names = poolOpen[1].split(/[,，]/).map((part) => {
            const t = part.trim();
            if (!t) return '';
            if (t.startsWith('"')) { try { return JSON.parse(t); } catch { return t; } }
            return t;
          }).filter(Boolean);
          return { type: 'sound_pool', names, close };
        }
        const km = /(?:^|\s)(每几轮播放一次节奏音|从第几句开始|每|首|间距|音高|音量|模式|句数)\s*[=＝]\s*$/u.exec(inside);
        if (km) return { type: 'sound_beat_value', key: km[1], inside, close };
        const nm = /^\s*(随机打字音\s*[（(][^）)]*[）)]|"(?:[^"\\]|\\.)*"|[^\s,，"]+)([\s\S]*)$/u.exec(inside);
        if (!nm) return null;
        let name = nm[1];
        if (name.startsWith('"')) { try { name = JSON.parse(name); } catch { return null; } }
        if (!name || name === '关闭') return null;
        const poolExpr = /^随机打字音\s*[（(]([^）)]*)[）)]$/u.exec(name);
        const poolNames = poolExpr ? poolExpr[1].split(/[,，]/).map((x) => x.trim()).filter(Boolean) : [];
        const valid = poolExpr
          ? poolNames.length >= 1 && poolNames.length <= 5 && !!sm?.parse?.('# 节奏音:' + name)
          : !!sm && (sm.beats?.includes(name) || sm.beatNames?.().includes(name) || !!sm.parse?.('# 节奏音:' + sm.quote(name)));
        if (!valid) return null;
        const tail = nm[2].trim();
        const tokens = tail ? tail.split(/\s+/) : [];
        if (tokens.some((t) => !/^(?:每几轮播放一次节奏音|从第几句开始|每|首|间距|音高|音量|模式|句数)\s*[=＝]\s*\S+$/u.test(t))) return null;
        return { type: 'sound_beat_next', used: tokens.map((t) => t.split(/[=＝]/)[0]), inside, close };
      }
    }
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
      if (k === 'dialog_mode' || k === 'interactive_mode') return { type: 'set_mode' };
      if (k === 'mirror_left' || k === 'mirror_right') return { type: 'set_bool' };
      if (k === 'major_side') return { type: 'set_side' };
      if (k === 'weaken_type' || k === 'interactive_weaken') return { type: 'set_weaken' };
      if (k === 'seat_system' || k === 'same_seat' || k === 'interactive_seats') return { type: 'set_seat' };
      if (['weaken_rate', 'portrait_in', 'portrait_out', 'portrait_dist'].includes(k)) return { type: 'set_num', key: k };
      if (k === 'host_char' || k === 'interactive_host') return { type: 'set_char' };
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

  /* ============ 互动指令：键 → 值 → 下一个键，一路 Tab 写出整句 ============ */
  // Tab 二级菜单里的交替人数；六人以上内核同样支持（turn6 … turn10），可从演出台的系统容器写入。
  const IV_TURNS = [['双人交替', 'turn'], ['三人交替', 'turn3'], ['四人交替', 'turn4'], ['五人交替', 'turn5'],
    ['六人交替', 'turn6'], ['七人交替', 'turn7'], ['八人交替', 'turn8'], ['九人交替', 'turn9'], ['十人交替', 'turn10']];
  // 数值参数的候选：第一项是系统默认值，后两档是常用值。
  const IV_NUM = { rate: [65, 45, 85], dur: [15, 8, 24], back: [45, 25, 70], down: [30, 15, 50], in_dur: [15, 8, 24], out_dur: [15, 8, 24], dist: [64, 40, 100] };
  // 每种互动指令能接的参数 [显示名, 内核键名]，顺序即菜单顺序。
  function ivKeys(mode) {
    if (mode === 'mirror' || mode === 'flip') return [['方位', 'side'], ['翻转', 'flip'], ['目标角色', 'target'], ['左侧镜像', 'mirror_left'], ['右侧镜像', 'mirror_right']];
    if (mode === 'clear' || mode === 'exit') return [['目标角色', 'target'], ['方位', 'side']];
    if (mode === 'off' || mode === 'normal') return [];
    return (mode === 'host' ? [['主角角色', 'host']] : []).concat([
      [mode === 'host' ? '主角侧' : '首位站位', 'major'], ['弱化', 'weaken'], ['弱化速度', 'rate'], ['切换时长', 'dur'],
      ['后退距离', 'back'], ['下沉距离', 'down'], ['入场时长', 'in_dur'], ['退场时长', 'out_dur'], ['滑入距离', 'dist'],
      ['模式', 'mode'], ['左侧镜像', 'mirror_left'], ['右侧镜像', 'mirror_right'],
    ]);
  }
  // 某个参数能填的值 [显示名, 内核值]：枚举给全部选项，数值给默认值和常用值，角色给角色表里的名字。
  function ivValues(key) {
    if (key === 'host' || key === 'target') return charNames().filter((n) => !['旁白', 'KP', 'Narrator'].includes(n)).map((n) => [n, n]);
    if (key === 'major') return [['左', 'left'], ['右', 'right']];
    if (key === 'side') return [['左', 'left'], ['右', 'right'], ['双侧', 'both']];
    if (key === 'weaken') return [['变暗', 'dim'], ['半透明', 'opacity'], ['模糊', 'blur'], ['退场', 'exit'], ['保持', 'none']];
    if (key === 'flip') return [['开启', '1'], ['关闭', '0'], ['切换', 'toggle']];
    if (key === 'mirror_left' || key === 'mirror_right') return [['开启', 'on'], ['关闭', 'off']];
    if (key === 'mode') return [['普通', 'normal'], ['双人交替', 'turn'], ['主角模式', 'host'], ['退出互动模式', 'off']];
    return (IV_NUM[key] || []).map((v, i) => [String(v) + (i === 0 ? '（默认）' : ''), String(v)]);
  }

  /* ============ 菜单项构建（对齐官方 init_snippets_options / bulid_menu_from_dict） ============ */
  function fxEffects() {
    const list = root.S?.perfCatalog?.effects || [];
    return list.filter((e) => e && e.tag === 'fx' && e.kind && e.kind !== 'stop' && e.kind !== 'clear');
  }
  function extFields(tag, kind) {
    const e = (root.S?.perfCatalog?.effects || []).find((x) => x && x.tag === tag && (x.kind || '') === kind);
    if (!e) return [];
    return [...(e.macroParams || []), ...(e.params || [])].filter((p) => p && p.key);
  }
  function fxFields(kind) {
    const e = fxEffects().find((x) => x.kind === kind);
    if (!e) return [];
    return [...(e.macroParams || []), ...(e.params || [])].filter((p) => p && p.key);
  }
  function menuItems(ctx) {
    const fixed = (key) => (S[key] || []).map((it) => ({ label: it[0], snippet: it[1], cpos: it[2], sep: it[3] === 'sep' }));
    const dyn = (labels, textFn, backFn) => labels.map((n) => ({ label: n, snippet: textFn(n), cpos: backFn(n) }));
    const head = (t) => ({ header: t });
    switch (ctx.type) {
      case 'command': {
        // Keep double Tab for dialogue and Down + Enter for a pause.
        const commands=fixed('command');
        return [...commands.slice(0,2),head('可视化搭建'),
          {label:'演出组合模板…',act:'showTemplates'},{label:'多人对话编排…',act:'showDialogue'},
          head('剧本指令'),...commands.slice(2)];
      }
      case 'dialogHeader': {
        const m=root.SoundMagic;
        // [角色] 后只列当前剧本/工程里真正定义过的声音，不再把内置合成音或未定义名称混进来。
        const defs=m?.definitions? [...m.definitions(root.S.doc?.rgl||'').keys()] : [];
        const audio=[...new Set(mediaNames('audio'))];
        const extra=[
          ['右滑入','<cross_pass_right_major=>'],['左滑入','<cross_pass_left_major=>'],
          ['上滑入','<cross_pass_up_major=>'],['下滑入','<cross_pass_down_major=>'],
          ['黑场推上','<black_pass_up_major=>'],['黑场推下','<black_pass_down_major=>'],
          ['跃入','<cross_leap_down_major=>'],['旋转进入','<cross_circular_major=>'],
          ['震屏','<shake8=>'],
        ].map(([label,snippet])=>({label,snippet,cpos:snippet.length-1}));
        const base=ctx.visual?menuItems({type:'ab_met'}):[];
        return [
          ...(ctx.visual?[head('切换效果'),...base.filter(it=>!it.act),head('更多切换效果'),...extra,...base.filter(it=>it.act)]:[]),
          head('仅本句 · 已定义变声预设'),
          ...defs.map(name=>({label:'音效魔术 · '+name,snippet:`<音效魔术=${name}>`})),
          {label:'音效魔术 · 关闭',snippet:'<音效魔术=关闭>'},
          ...(audio.length?[head('仅本句 · 工程内已定义音效（节奏音）'),...audio.map(name=>({label:'节奏音 · '+name,snippet:`<节奏音=${m?.quote?m.quote(name):name}>`}))]:[]),
        ];
      }
      case 'set': return fixed('set');
      case 'interactive': return IV_TURNS.map(([label, snippet]) => ({ label, snippet, cpos: snippet.length + 2 })).concat([
        { label: '主角模式', snippet: 'host', cpos: 6 },
        { label: '镜像翻转', snippet: 'mirror', cpos: 8 },
        { label: '立绘退场', snippet: 'clear', cpos: 7 },
        { label: '互动设置', snippet: 'settings', cpos: 10 },
        { label: '退出互动模式', snippet: 'off', cpos: 5 },
      ]);
      // 选完互动子命令后：开 / 关 / 设置（设置会把整行改成 <interactive:子命令:settings>:）。
      case 'interactive_actions':
        return [
          { label: '开', snippet: 'on', cpos: 2 },
          { label: '关', snippet: 'off', cpos: 3 },
          { label: '设置…', snippet: `<interactive:${ctx.mode}:settings>:`, cpos: 0, force: true },
        ];
      case 'interactive_system':
        return [['同场单席制', 'single'], ['同场双席制', 'double']].map(([label, snippet]) => ({ label, snippet, cpos: snippet.length }));
      // 三步都只给「键=」：选完再按 Tab 出值，填完值再按 Tab 出下一个键，直到写完整句。
      case 'interactive_params':
        return ivKeys(ctx.mode).map(([name, key]) => ({ label: name + '=', snippet: key + '=', cpos: key.length + 1 }));
      case 'interactive_value':
        return ivValues(ctx.key).map(([label, value]) => ({ label, snippet: value, cpos: value.length }));
      case 'interactive_next':
        return ivKeys(ctx.mode).filter(([, key]) => !ctx.used.includes(key))
          .map(([name, key]) => ({ label: '，' + name + '=', snippet: ',' + key + '=', cpos: key.length + 2 }));
      case 'ext_kind': {
        const map = new Map();
        for (const e of root.S?.perfCatalog?.effects || []) if (e && e.tag === ctx.tag && e.kind) map.set(e.kind, e.name || e.kind);
        return [...map].map(([kind, label]) => ({ label, snippet: kind, cpos: kind.length }));
      }
      case 'ext_param': {
        const used = ctx.used || [];
        return extFields(ctx.tag, ctx.kind).filter((p) => !used.includes(p.key)).map((p) => {
          const snip = (ctx.leadComma ? ',' : '') + p.key + '=';
          return { label: (p.name || p.key) + '=', snippet: snip, cpos: snip.length };
        });
      }
      case 'ext_value': {
        const f = extFields(ctx.tag, ctx.kind).find((p) => p.key === ctx.key);
        let opts = [];
        if (f?.options?.length) opts = f.options.map((o) => [String(o.label ?? o.value), String(o.value)]);
        else {
          const presets = { amount: ['1', '0.8', '1.3'], strength: ['16', '14', '20'], dur: ['24', '30', '20'], speed: ['1', '1.5', '0.8'], frames: ['24', '30', '40'], target: [''], mode: ['in', 'out'] };
          const list = [...(presets[ctx.key] || [])];
          if (f?.default != null && f.default !== '') list.unshift(String(f.default));
          opts = [...new Set(list)].map((v) => [v, v]);
        }
        return opts.map(([label, value]) => ({ label, snippet: value, cpos: value.length }));
      }
      case 'ext_next': {
        const used = ctx.used || [];
        return extFields(ctx.tag, ctx.kind).filter((p) => !used.includes(p.key)).map((p) => {
          const snip = ',' + p.key + '=';
          return { label: '，' + (p.name || p.key) + '=', snippet: snip, cpos: snip.length };
        });
      }
      case 'at_time': {
        const lead = ctx.prefixComma ? ',' : '';
        const out = [head('定时：时间=(开始帧,结束帧)，或 时长=帧数；例如 时间=(0,30) 表示 30 帧后开始、持续 30 帧')];
        for (const v of [30, 60, 90, 120]) {
          const snip = `${lead}time=(0,${v})`;
          out.push({ label: (v === 30 ? '默认 ' : '') + `时间=(0,${v})`, snippet: snip, cpos: snip.length });
        }
        const dsnip = `${lead}duration=`;
        out.push({ label: '时长=', snippet: dsnip, cpos: dsnip.length });
        return out;
      }
      case 'at_extra': {
        const used = ctx.used || [];
        const hasKey = (aliases) => used.some((k) => aliases.includes(k));
        const out = [head('继续添加参数（可留空）')];
        if (!ctx.hasTime && !hasKey(['duration', '时长', '持续帧数', 'hold'])) out.push({ label: '时长=', snippet: ',duration=', cpos: 10 });
        if (!hasKey(['track', '轨道'])) out.push({ label: '轨道=', snippet: ',track=', cpos: 7 });
        out.push({ label: '完成（结束这一行）', act: 'done' });
        return out;
      }
      case 'at_value': {
        const vals = ctx.key === 'track' ? ['0（主线）', '1', '2', '3'] : ['30', '60', '90', '120'];
        return vals.map((label) => { const v = label.split('（')[0]; return { label, snippet: v, cpos: v.length }; });
      }
      case 'fx_kind': {
        const S = root.ShowSyntax;
        if (!S) return [];
        const list = S.effects();
        const groups = root.S?.perfCatalog?.groups || [];
        const order = ['lens', 'flash', 'mood', 'camera', 'particle', 'curtain', 'transition', 'act', 'text', 'video', 'misc'];
        const out = [head('选择特效（Tab 自动补：动作 → 目标 → 时间 → 强度 → 其他参数）')];
        for (const gid of order) {
          const items = list.filter((e) => e.group === gid).map((e) => {
            const base = S.displayName(e, 'zh-CN') || e.name || e.kind;
            const snippet = e.id + (S.supportsTarget(e) ? '' : '>:');
            return { label: base, snippet, cpos: snippet.length };
          });
          if (!items.length) continue;
          const g = groups.find((x) => x.id === gid);
          out.push({ label: (g?.name || S.groupLabel({ group: gid })) + ' · ' + items.length + ' 项 ›', group: items });
        }
        return out;
      }
      case 'show_target': {
        const S = root.ShowSyntax, def = S?.find(ctx.defId);
        if (!def) return [];
        const out = [{ label: '整屏（不指定目标）', snippet: '>:', cpos: 2 }];
        if (def.id === 'fx.shake') {
          const snip = '=background>:';
          out.push({ label: '只震背景', snippet: snip, cpos: snip.length });
        } else if (S.supportsTarget(def)) {
          for (const name of charNames()) {
            const snip = '=' + name + '>:';
            out.push({ label: name, snippet: snip, cpos: snip.length });
          }
        }
        return out;
      }
      case 'show_time': {
        const def = root.ShowSyntax?.find(ctx.defId);
        if (!def) return [];
        const seen = new Set(), out = [];
        const lead = ctx.prefixComma ? ',' : '';
        const add = (v, label) => {
          v = Math.max(0, Math.round(Number(v) || 0));
          if (seen.has(v)) return; seen.add(v);
          const snip = `${lead}time=(0,${v})`;
          out.push({ label: label || `时间=(0,${v})`, snippet: snip, cpos: snip.length });
        };
        const d = Number(def.defaultDur) || 0;
        add(d, d === 0 ? '默认 时间=(0,0) · 一直持续' : `默认 时间=(0,${d})`);
        for (const v of [12, 24, 30, 45, 60, 90, 120]) add(v);
        return [head('时间范围：时间=(开始帧,结束帧)，选默认后可继续手改')].concat(out);
      }
      case 'show_value': {
        const S = root.ShowSyntax, def = S?.find(ctx.defId), p = S?.primary(def);
        if (!p) return [];
        const base = String(p.default === '' ? '1' : p.default);
        const presets = {
          amount: ['0.5', '0.8', '1'], strength: ['1', '8', '16'], size: ['1', '40', '72'],
          volume: ['50', '80', '100'], opacity: ['0.5', '1'], speed: ['0.5', '1', '1.5'],
          scale: ['0.5', '1'], x: ['960'], y: ['540'], angle: ['-6', '0', '6'],
        }[p.key] || [];
        const vals = [...new Set([base, ...presets])];
        const lead = ctx.prefixComma ? ',' : '';
        return [head(`${p.name}：${p.key}=(起始值,结束值)，两个相同就是恒定值`)].concat(vals.map((v) => {
          const tup = `(${v},${v})`, snip = lead + p.key + '=' + tup;
          return { label: (v === base ? '默认 ' : '') + `${p.name}=${tup}`, snippet: snip, cpos: snip.length };
        }));
      }
      case 'show_extra': {
        const S = root.ShowSyntax, def = S?.find(ctx.defId);
        if (!def) return [];
        const used = ctx.used || [], lead = ctx.prefixComma ? ',' : '';
        const out = [head('继续添加参数（Tab 选参数，Esc 结束）')];
        for (const p of S.extraFields(def, used)) {
          const snip = lead + p.key + '=';
          const label = (p.name || p.key) + (p.default !== '' ? `（默认 ${p.default}）` : '');
          out.push({ label, snippet: snip, cpos: snip.length });
        }
        out.push({ label: '完成（结束这一行）', act: 'done' });
        return out;
      }
      case 'show_extra_value': {
        const S = root.ShowSyntax, def = S?.find(ctx.defId);
        const field = S?.fields(def).find((p) => p.key === ctx.key);
        if (!field) return [];
        const out = [];
        if (field.options?.length) {
          for (const o of field.options) {
            const val = String(o.value);
            out.push({ label: o.label ?? val, snippet: val, cpos: val.length });
          }
        } else if (field.type === 'target') {
          for (const n of charNames()) out.push({ label: n, snippet: n, cpos: n.length });
        } else if (field.type === 'coords') {
          for (const v of ['(960,540)', '(1268,612)', '(0,0)']) out.push({ label: v, snippet: v, cpos: v.length });
        } else if (field.type === 'color') {
          for (const v of ['#fff8ea', '#ff0000', '#00ff00', '#0000ff', '#000000', '#ffffff']) {
            out.push({ label: v, snippet: v, cpos: v.length });
          }
        } else if (field.type === 'int' || field.type === 'float') {
          const base = field.default !== '' ? field.default : '1';
          const presets = { strength: ['16', '14', '20'], dur: ['24', '30', '20'], amount: ['0.8', '0.5', '1'], frames: ['24', '30', '40'] }[field.key] || [];
          for (const v of [...new Set([base, ...presets])]) out.push({ label: v, snippet: v, cpos: v.length });
        } else {
          out.push({ label: '（直接输入文字，然后按 Tab 继续）', act: 'done' });
        }
        return out;
      }
      case 'sound_fx': {
        const sm = root.SoundMagic, defs = sm?.definitions ? sm.definitions(root.S.doc?.rgl || '') : new Map();
        const names = [...new Set([...Object.keys(sm?.presets || {}).filter((n) => n !== '原声'), ...defs.keys(), ...(sm?.combos ? sm.combos.keys() : [])])];
        const q = (n) => (sm?.quote ? sm.quote(n) : n);
        const suffix = ctx.close ? '>' : '';
        return [head('选择变声预设（可继续按 Tab 设 强度/音高/回声/句数）'),
          ...names.map((n) => { const snippet = q(n); return { label: n, snippet: snippet + suffix, cpos: snippet.length }; }),
          { label: '关闭变声', snippet: '关闭' + suffix, cpos: 2 }];
      }
      case 'sound_fx_next': {
        const keys = [
          ['强度', '变声强度 0~100'],
          ['音高', '变声偏移半音 -12~12'],
          ['回声', '回声 0~90'],
          ['句数', '生效句数，0=一直生效'],
        ];
        const suffix = ctx.close ? '>' : '';
        return [head('继续设置（可留空）：强度=变声强度；音高=偏移半音；回声=回声；句数=生效多少句'),
          ...keys.filter(([k]) => !(ctx.used || []).includes(k)).map(([k]) => {
            const base = ' ' + k + '=';
            return { label: k + '=', snippet: base + suffix, cpos: base.length };
          })];
      }
      case 'sound_fx_value': {
        const vals = {
          强度: ['90', '70', '50', '100'],
          音高: ['0', '-3', '3', '-7', '7'],
          回声: ['8', '20', '40', '0'],
          句数: ['3', '5', '10', '0'],
        }[ctx.key] || [];
        const help = {
          强度: '强度：变声强度 0~100',
          音高: '音高：偏移半音 -12~12，负数更低沉',
          回声: '回声：0~90',
          句数: '句数：生效多少句，0=一直生效',
        }[ctx.key];
        const suffix = ctx.close ? '>' : '';
        return (help ? [head(help)] : []).concat(vals.map((v) => ({ label: v, snippet: v + suffix, cpos: v.length })));
      }
      case 'sound_beat': {
        const sm = root.SoundMagic;
        const beats = sm?.beatNames ? sm.beatNames() : (sm?.beats || []).filter((n) => n !== '关闭');
        const q = (n) => (sm?.quote ? sm.quote(n) : n);
        const combo = '哒哒哒 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换';
        const suffix = ctx.close ? '>' : '';
        const randomSnip = '随机打字音()' + suffix;
        return [head('选择节奏音；下一步可设 每几轮播放一次节奏音=几句一轮，从第几句开始=每轮第几句响（1=第1、1+周期…句，2=第2、2+周期…句），模式=遇到原录音时怎么办'),
          { label: '随机打字音（最多5个音效随机播放）', snippet: randomSnip, cpos: '随机打字音('.length },
          ...beats.map((n) => { const snippet = q(n); return { label: n, snippet: snippet + suffix, cpos: snippet.length }; }),
          { label: '示例：哒哒哒 每 3 句一轮、第 3 句响', snippet: combo + suffix, cpos: combo.length },
          { label: '关闭节奏音', snippet: '关闭' + suffix, cpos: 2 }];
      }
      case 'sound_pool': {
        const sm = root.SoundMagic;
        const chosen = ctx.names || [];
        const q = (n) => (sm?.quote ? sm.quote(n) : n);
        const all = sm?.beatNames ? sm.beatNames() : (sm?.beats || []).filter((n) => n !== '关闭');
        const out = [head(`随机打字音 · 已选 ${chosen.length}/5（每句按台词行稳定随机选一个播放）`)];
        if (chosen.length) out.push({ header: '已选：' + chosen.join('、') });
        if (chosen.length < 5) {
          for (const n of all.filter((n) => !chosen.includes(n))) {
            const base = (chosen.length ? ',' : '') + q(n);
            const snippet = base + (chosen.length === 0 && ctx.close ? ')>' : '');
            out.push({ label: n, snippet, cpos: base.length });
          }
        }
        if (chosen.length) out.push({ label: '完成（继续设置节奏参数）', snippet: ctx.close ? ')>' : '', cpos: 1 });
        return out;
      }
      case 'sound_beat_value': {
        const keyName = ctx.key === '每' ? '每几轮播放一次节奏音' : ctx.key === '首' ? '从第几句开始' : ctx.key;
        const every = Math.max(1, Math.min(999, Number((/(?:^|\s)(?:每几轮播放一次节奏音|每)\s*[=＝]\s*(\d+)/u.exec(ctx.inside || '') || [])[1]) || 3));
        const vals = {
          '每几轮播放一次节奏音': ['3', '2', '1', '4'],
          '从第几句开始': [...new Set([Math.min(3, every), 1, 2, every])].filter((v) => v >= 1 && v <= every).map(String),
          模式: ['替换', '叠加', '空白'],
          间距: ['102', '80', '120', '160', '200'],
          音高: ['0', '-3', '3', '-6', '6'],
          音量: ['62', '40', '80', '100'],
          句数: ['3', '5', '10', '0'],
        }[keyName] || [];
        const help = {
          '每几轮播放一次节奏音': '每几轮播放一次节奏音：每隔几句有效对白响一次（1=每句都响，3=隔 2 句响 1 次；也就是以这几句为一轮）',
          '从第几句开始': '从第几句开始：每一轮从第几句开始响（1=第1、1+每…句；2=第2、2+每…句；不能大于「每几轮播放一次节奏音」，省略时默认等于它）',
          模式: '模式：遇到原有录音时——替换=只播节奏并静音原录音；叠加=保留原录音再叠加节奏；空白=保留原录音，只给没录音的句子补节奏',
          间距: '间距：相邻字音的间隔毫秒（45~380）',
          音高: '音高：偏移半音，负数更低沉（-12~12）',
          音量: '音量：节奏音音量 0~100',
          句数: '句数：生效多少句，0=一直生效',
        }[keyName];
        const suffix = ctx.close ? '>' : '';
        return (help ? [head(help)] : []).concat(vals.map((v) => ({ label: v, snippet: v + suffix, cpos: v.length })));
      }
      case 'sound_beat_next': {
        const keys = ['每几轮播放一次节奏音', '从第几句开始', '模式', '间距', '音高', '音量', '句数'];
        const used = (ctx.used || []).map((k) => k === '每' ? '每几轮播放一次节奏音' : k === '首' ? '从第几句开始' : k);
        const suffix = ctx.close ? '>' : '';
        return [head('继续设置（可留空）：每几轮播放一次节奏音=几句一轮（每隔几句响一次）；从第几句开始=每轮第几句响（省略=周期）；模式=遇到原录音时怎么办（替换=静音原音只留节奏 / 叠加=原音+节奏 / 空白=只补无录音句）'),
          ...keys.filter((k) => !used.includes(k)).map((k) => {
            const base = ' ' + k + '=';
            return { label: k + '=', snippet: base + suffix, cpos: base.length };
          })];
      }
      case 'set_mode': return [['普通','normal'],['交替','turn'],['主角','host'],['关闭','off']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
      case 'set_bool': return [['开启','on'],['关闭','off']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
      case 'set_side': return [['左','left'],['右','right']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
      case 'set_weaken': return [['变暗','dim'],['半透明','opacity'],['模糊','blur'],['退场','exit'],['保持','none']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
      case 'set_seat': return [['同场单席制','single'],['同场双席制','double']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
      case 'set_num': {
        const presets={weaken_rate:['65','45','85'],portrait_in:['15','8','24'],portrait_out:['15','8','24'],portrait_dist:['64','40','100']};
        return (presets[ctx.key]||[]).map(v=>({label:v,snippet:v,cpos:v.length}));
      }
      case 'set_char': return dyn(charNames().filter((n)=>!['旁白','KP','Narrator'].includes(n)),(n)=>n,(n)=>n.length);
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
        const canon = root.CommandZh?.canonicalToken ? root.CommandZh.canonicalToken(t) : t;
        cls = /^<(set|move|table)/i.test(canon) ? 'g' : 'm';
        if (/black|white|cross|replace|w2w|l2l|all|run|NA|stop/.test(canon)) cls = 'k';
        if (/^<(?:particle|fx|camera|act|curtain|title|compose|video|interactive)\b/i.test(canon)) cls='o';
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

  // 从上到下：编辑、播放与配音、输出、批量操作。图标、朗读名称与按键说明只维护一份。
  const railGroups = [
    [['save','save','保存工程','Ctrl+S'], ['undo','undo','撤销','Ctrl+Z'], ['redo','redo','重做','Ctrl+Y'],
      ['find','search','查找与替换','Ctrl+F']],
    [['templates','sparkle','演出组合模板'],['dialogue','duet','多人互动编排'],['preview','play','在专业模式播放预览'], ['magic','sliders-horizontal','音效魔术与节奏音']],
    [['exportpr','cut-list','导出 PR 工程（XML）'], ['exportvideo','film','导出视频']],
    [['asteriskAdd','star-add','添加语音合成星标'], ['asteriskDel','star-remove','移除语音合成星标'],
      ['intelImport','import','智能导入剧本']],
  ];
  function railHTML() {
    return railGroups.map(group=>group.map(([action,icon,label,key])=>`
      <button type="button" data-ract="${action}" aria-label="${label}" tabindex="${action==='save'?0:-1}"
        ${key?`aria-keyshortcuts="${key.replace('Ctrl','Control')}"`:''}>
        <svg aria-hidden="true" focusable="false"><use href="#i-${icon}"/></svg>
      </button>`).join('')).join('<span class="rgl-rail-sep" aria-hidden="true"></span>');
  }

  function mount(host, opts) {
    if (!host) return null;
    opts = opts || {};
    const popup = document.querySelector('#rglPopup') || document.createElement('div');
    popup.className='rgl-popup'; popup.id='rglPopup'; popup.hidden=true;
    document.body.appendChild(popup);
    host.innerHTML = `
      <div class="rgl-editor" id="rglEditor">
        <div class="rgl-gutter" id="rglGutter"></div>
        <div class="rgl-area">
          <pre class="rgl-highlight" id="rglHighlight" aria-hidden="true"></pre>
          <textarea class="rgl-input" id="rglInput" aria-label="剧本正文" spellcheck="false" autocomplete="off" wrap="off"></textarea>
        </div>
        <div class="rgl-rail" role="toolbar" aria-label="剧本工具" aria-orientation="vertical">${railHTML()}</div>
        <div class="rgl-tool-hint" aria-hidden="true" hidden><span></span><kbd></kbd></div>
      </div>
      <div class="rgl-findbar" id="rglFindBar" role="search" aria-label="查找与替换" hidden>
        <div class="rgl-findbar-row">
          <label class="rgl-find-label" for="rglFindQ">查找：</label>
          <input id="rglFindQ" aria-label="查找" placeholder="">
          <label class="rgl-find-regex" title="正则表达式"><input type="checkbox" id="rglRegex"><span>正则</span></label>
          <button type="button" data-ract="findNext">查找</button>
          <button type="button" class="rgl-find-close" data-ract="findClose" aria-label="关闭查找" title="关闭查找"><svg><use href="#i-close"/></svg></button>
        </div>
        <div class="rgl-findbar-row">
          <label class="rgl-find-label" for="rglFindR">替换：</label>
          <input id="rglFindR" aria-label="替换为" placeholder="">
          <button type="button" data-ract="replace">替换</button>
          <button type="button" data-ract="replaceAll">全部替换</button>
          <span class="rgl-find-sp" aria-hidden="true"></span>
        </div>
        <span id="rglFindInfo" class="rgl-findinfo" aria-live="polite"></span>
      </div>`;

    const input=host.querySelector('#rglInput'), hl=host.querySelector('#rglHighlight');
    const gutter=host.querySelector('#rglGutter'), findbar=host.querySelector('#rglFindBar');
    const rail=host.querySelector('.rgl-rail'), hint=host.querySelector('.rgl-tool-hint');
    const tools=Array.from(rail.querySelectorAll('button'));
    const readOnly=!!opts.readOnly;
    input.readOnly=rail.hidden=readOnly;

    let searchQ = '', searchRe = false, hits = [], hitCur = -1, activeLine = 0;
    let hist = [], hpos = -1, histTimer = null;
    const events = new AbortController();
    const owner=root.S.doc, episode=root.S.source?.episode;
    const alive = () => !events.signal.aborted && input.isConnected &&
      (readOnly || (root.S.doc===owner && root.S.source?.episode===episode));
    function position() {
      return {start:input.selectionStart, end:input.selectionEnd, dir:input.selectionDirection,
        top:input.scrollTop, left:input.scrollLeft};
    }
    const undoTool=rail.querySelector('[data-ract="undo"]'), redoTool=rail.querySelector('[data-ract="redo"]');
    function historyTools(pending=false) {
      undoTool.setAttribute('aria-disabled',String(!pending && hpos<=0));
      redoTool.setAttribute('aria-disabled',String(pending || hpos>=hist.length-1));
    }
    function pushHistory() {
      clearTimeout(histTimer); histTimer=null;
      const state={value:input.value, ...position()};
      if (hist[hpos]?.value===state.value) { Object.assign(hist[hpos],state); historyTools(); return; }
      hist.length=hpos+1;
      hist.push(state);
      if (hist.length>200) hist.shift();
      hpos=hist.length-1; historyTools();
    }
    function scheduleHistory() {
      if (readOnly) return;
      clearTimeout(histTimer);
      histTimer=setTimeout(pushHistory,450); historyTools(true);
    }
    function snapshot() { if (!readOnly) pushHistory(); }
    function resetHistory() { hist=[]; hpos=-1; pushHistory(); }
    function restore(state, focus=true) {
      if (focus) input.focus({preventScroll:true});
      input.setSelectionRange(state.start,state.end,state.dir);
      input.scrollTop=state.top; input.scrollLeft=state.left;
      syncScroll();
    }
    // 浏览器重写 value 会先定位到文末。普通操作只改目标区间；历史与批量操作共用位置恢复。
    function replaceRange(from, to, text, state, focus=true, relocation) {
      if (readOnly || !alive()) return;
      closePopup(); snapshot();
      input.setRangeText(text,from,to,'preserve');
      input.setSelectionRange(state.start,state.end,state.dir);
      commit(relocation?.forward); refresh(); restore(state,focus); updateActiveLine();
      if (focus && state.start===state.end) revealCaret();
      pushHistory();
      if(relocation)hist[hpos].relocation=relocation;
    }
    function replaceSelection(text) {
      text=text.replace(/\r\n?/g,'\n');
      const st=position(), end=st.start+text.length;
      replaceRange(st.start,st.end,text,{...st,start:end,end});
    }
    function replaceRows(value) {
      if (value===input.value) return;
      replaceRange(0,input.value.length,value,root.CommandZh.mapSelection(input.value,value,position()));
    }
    function applyHistory(dir) {
      if (readOnly) return;
      closePopup(); snapshot();
      const state=hist[hpos+dir];
      if (!state) return;
      const relocate=dir<0?hist[hpos].relocation?.back:state.relocation?.forward;
      hpos+=dir; historyTools();
      input.value=state.value;
      input.setSelectionRange(state.start,state.end,state.dir);
      commit(relocate); refresh(); restore(state); updateActiveLine();
    }

    // 查找、跳转、替换都消费同一份匹配。区间有序，绘制时逐行前进，不逐行遍历所有命中。
    let searchValue, searchPattern, invalidSearch=false;
    function lineRanges() {
      const pattern=(searchRe?'r':'s')+searchQ, val=input.value;
      if (pattern===searchPattern && val===searchValue) return hits;
      searchValue=val; searchPattern=pattern; invalidSearch=false; hits=[]; hitCur=-1;
      if (!searchQ) return hits;
      if (searchRe) {
        let re;
        try { re=new RegExp(searchQ,'g'); } catch { invalidSearch=true; return hits; }
        for (const m of val.matchAll(re)) {
          if (!m[0]) continue;
          hits.push({start:m.index,end:m.index+m[0].length,captures:m.slice(1)});
        }
      } else {
        let i=0;
        while ((i=val.indexOf(searchQ,i))!==-1) {
          hits.push({start:i,end:i+searchQ.length}); i+=searchQ.length;
        }
      }
      if (hits.length) hitCur=0;
      return hits;
    }
    function renderLine(line, start, ranges, first) {
      if (!ranges || !ranges.length) return highlightLine(line);
      // 把命中区间切成片段，命中段包 mark；未命中段照常着色
      let out = '', pos = 0;
      const end = start + line.length;
      for (let idx=first; idx<ranges.length && ranges[idx].start<end; idx++) {
        const r=ranges[idx];
        const a = Math.max(r.start, start) - start;
        const b = Math.min(r.end, end) - start;
        if (a > pos) out += highlightLine(line.slice(pos, a));
        out += `<mark class="rgl-hit${r === hits[hitCur] ? ' cur' : ''}">${esc(line.slice(a, b))}</mark>`;
        pos = b;
      }
      if (pos < line.length) out += highlightLine(line.slice(pos));
      return out || '&nbsp;';
    }
    // 刷新高亮时顺带记录行首。光标、弹层、试听和跳转共用，不再反复切分光标前的全文。
    const starts=[];
    function lineNumber(pos) {
      let lo=0, hi=starts.length;
      while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if (starts[mid]<=pos) lo=mid+1; else hi=mid;
      }
      return Math.max(1,lo);
    }
    let painted=[],paintedSearch=false,paintedErrors=new Set(),paintedActive=-1;
    function refresh() {
      const lines=input.value.split('\n'),ranges=lineRanges(),errors=new Set(currentErrors||[]);
      const searching=!!ranges.length;
      // 不让短词或正则把几十万处匹配同时展开成 DOM；仍可查找和替换所有命中。
      const paintedRanges=ranges.length>2000 ? ranges.slice(Math.max(0,hitCur-1000),Math.max(0,hitCur-1000)+2000) : ranges;
      const same=painted.length===lines.length&&hl.childElementCount===lines.length&&gutter.childElementCount===lines.length;
      let h='',g='',off=0,first=0;
      starts.length=lines.length;
      for(let i=0;i<lines.length;i++){
        starts[i]=off;
        const n=i+1,line=lines[i],err=errors.has(n);
        if(!same||painted[i]!==line||searching||paintedSearch){
          while (first<paintedRanges.length && paintedRanges[first].end<=off) first++;
          const html=renderLine(line,off,paintedRanges,first);
          if(same)hl.children[i].innerHTML=html;
          else h+='<span>'+html+'</span>\n';
        }
        if(!same||paintedErrors.has(n)!==err||((n===activeLine)!==(n===paintedActive))){
          const cls=`ln${n===activeLine?' active':''}${err?' err':''}`,title=err?'这一行有语法错误':'右键预览该行';
          if(same){gutter.children[i].className=cls;gutter.children[i].title=title;}
          else g+=`<div class="${cls}" data-line="${n}" title="${title}">${n}</div>`;
        }
        off+=line.length+1;
      }
      if(!same){hl.innerHTML=h;gutter.innerHTML=g;}
      painted=lines;paintedSearch=searching;paintedErrors=errors;paintedActive=activeLine;
      syncScroll();updateInfo();
    }
    function updateInfo() {
      const info = findbar.querySelector('#rglFindInfo');
      if (info) info.textContent = invalidSearch ? '正则无效' : searchQ ? (hits.length ? `${hitCur + 1}/${hits.length}` : '0/0') : '';
    }
    const area=input.parentElement;
    function syncScroll() {
      hl.scrollTop=input.scrollTop; hl.scrollLeft=input.scrollLeft; gutter.scrollTop=input.scrollTop;
      area.style.setProperty('--rgl-scroll',input.scrollTop+'px');
      area.style.setProperty('--rgl-row',String(activeLine-1));
    }
    let lastEdit=0;
    function commit(relocation) {
      if (readOnly || !root.S.doc || !alive()) return;
      if (root.S.doc.rgl === root.CommandZh.source(input)) return;
      if (Date.now()-lastEdit>900 || root.S.undo.at(-1)?.label!=='普通模式编辑') root.mark('普通模式编辑');
      lastEdit=Date.now(); root.commitSource(input,relocation);
      root.S.ui.dirty = true;
      root.scheduleCompile && root.scheduleCompile();
    }
    function load() {
      closePopup();
      if (!root.S.doc && opts.value == null) return;
      root.CommandZh.load(input, opts.value != null ? String(opts.value) : String(root.S.doc.rgl || ''));

      input.setSelectionRange(0,0); input.scrollTop=input.scrollLeft=0;
      resetHistory();
      activeLine = 1;
      refresh();
      if (opts.onLoaded) opts.onLoaded(input.value);
    }
    function setActive(n) {
      n = Math.max(0, Number(n) || 0);
      if (n===activeLine) {
        if (!readOnly && root.S.selection?.line!==n) opts.onLine?.(n);
        return;
      }
      activeLine = n;
      area.style.setProperty('--rgl-row',String(n-1));
      if (opts.onLine) opts.onLine(n);
      gutter.children[paintedActive-1]?.classList.remove('active');
      gutter.children[n-1]?.classList.add('active');paintedActive=n;
    }
    function updateActiveLine() {
      setActive(lineNumber(input.selectionStart));
    }
    function rowStart(text,pos) { return pos ? text.lastIndexOf('\n',pos-1)+1 : 0; }
    function rowEnd(text,pos) { const end=text.indexOf('\n',pos); return end<0 ? text.length : end; }
    function insert(snippet, cpos, forceLine) {
      if (readOnly || !alive()) return;
      const st=position(), text=input.value, from=rowStart(text,st.start), to=rowEnd(text,st.end);
      const prefix=forceLine?'':text.slice(from,st.start), suffix=forceLine?'':text.slice(st.end,to);
      const row=prefix+snippet+suffix, view=root.CommandZh.show(root.CommandZh.read(row));
      // 有些模板的落点故意跨过右侧已有的括号，但不能跨到下一行。
      const pos=prefix.length+(forceLine ? snippet.length : (cpos??snippet.length));
      const caret=from+root.CommandZh.locate(row,view,Math.min(row.length,pos));
      replaceRange(from,to,view,{...st,start:caret,end:caret});
    }
    let choices=[], choice=-1, choiceDocs=[];
    function updatePopupDoc() {
      const box = popup.querySelector('#rglPopupDoc');
      if (!box) return;
      const doc = choiceDocs[choice];
      if (!doc || !doc.desc) { box.hidden = true; return; }
      const exHtml = doc.ex ? `<code class="rgl-doc-ex">${esc(doc.ex)}</code>` : '';
      const nextHtml = doc.next ? `<span class="rgl-doc-next">${esc(doc.next)}</span>` : '';
      box.innerHTML = `<div class="rgl-doc-desc">${esc(doc.desc)}</div>${(exHtml || nextHtml) ? `<div class="rgl-doc-meta">${exHtml}${nextHtml}</div>` : ''}`;
      box.hidden = false;
    }
    function choose(index,scroll=true) {
      choices[choice]?.setAttribute('aria-selected','false');
      choice=index;
      const button=choices[choice];
      if (!button) return;
      button.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',button.id);
      if (scroll) button.scrollIntoView({block:'nearest',inline:'nearest'});
      updatePopupDoc();
    }
    function popupKey(e) {
      if (popup.hidden) return false;
      if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !['ArrowDown','ArrowUp','Enter','Tab','Escape','Home','End'].includes(e.key)) {
        closePopup(); return false;
      }
      e.preventDefault(); e.stopPropagation();
      if (e.key==='Escape') closePopup();
      else if (e.key==='Enter' || e.key==='Tab') choices[choice]?.click();
      else if (e.key==='Home' || e.key==='End') choose(e.key==='Home'?0:choices.length-1);
      else choose((choice+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length);
      return true;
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
      function paint(options) {
        const docsByIdx = [];
        const rowsHtml = options.map((it,i)=>{
          if (it.header) return `<div class="rgl-head">${esc(it.header)}</div>`;
          if (it.seponly) return '<div class="rgl-sep"></div>';
          const info = docForItem(ctx, it);
          if (!it.disabled) docsByIdx.push(info);
          const tip = info?.desc ? ` title="${esc(info.desc)}"` : '';
          return `<button type="button" role="option" tabindex="-1" id="rglChoice${i}" data-i="${i}" aria-selected="false"${tip} ${it.disabled?'disabled':''}>${esc(it.label)}</button>${it.sep?'<div class="rgl-sep"></div>':''}`;
        }).join('');
        popup.innerHTML = `<div class="rgl-list">${rowsHtml}</div><div class="rgl-doc" id="rglPopupDoc" aria-live="polite" hidden></div>`;
        choices=Array.from(popup.querySelectorAll('.rgl-list button:enabled')); choice=-1;
        choiceDocs=docsByIdx;
        if (!choices.length) { closePopup(); return; }
        input.focus({preventScroll:true});
        popup.hidden=false;
        const listEl = popup.querySelector('.rgl-list');
        if (listEl) listEl.scrollTop = 0;
        choose(0);
        placePopup();
        popup.onclick=ev=>{
          const button=ev.target.closest('button:enabled');
          if (!button || popup.hidden) return;
          const it=options[+button.dataset.i];
          if (it.group) return paint([{label:'‹ 全部标签',back:options},...it.group]);
          if (it.back) return paint(it.back);
          if (it.act) { runAct(it.act); return; }
          insert(it.snippet,it.cpos,it.force);
          closePopup();
        };
      }
      paint(items);
    }
    function closePopup() {
      popup.hidden=true; popup.onclick=null; choices=[]; choice=-1;
      input.removeAttribute('aria-activedescendant');
    }
    popup.setAttribute('role','listbox'); popup.setAttribute('aria-label','剧本补全');
    input.setAttribute('aria-controls',popup.id);
    popup.onmousedown=e=>{ if (e.target.closest('button')) e.preventDefault(); };
    popup.addEventListener('pointermove',e=>{
      if (!e.movementX && !e.movementY) return;
      const i=choices.indexOf(e.target.closest('button'));
      if (i>=0 && i!==choice) choose(i,false);
    },{signal:events.signal});
    document.addEventListener('pointerdown',e=>{
      if (!popup.contains(e.target)) closePopup();
      if (!ctxMenu.contains(e.target)) ctxMenu.hidden=true;
    },{signal:events.signal});
    window.addEventListener('resize',closePopup,{signal:events.signal});
    function openShow(tab){
      if(!alive()||readOnly)return;
      const line=lineNumber(input.selectionStart),view=position();input.blur();
      root.ShowHub.open(tab,line,()=>{if(alive()){restore(view,true);updateActiveLine();}}).catch(e=>root.toast(e.message,'warn'));
    }
    async function runAct(act) {
      closePopup();
      if(act==='showTemplates'||act==='showDialogue'){openShow(act==='showTemplates'?'templates':'dialogue');return;}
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
      if (readOnly || !alive()) return false;
      const {start,end}=position(), text=input.value;
      const up=text.slice(rowStart(text,start),start), row=up+text.slice(end,rowEnd(text,end));
      const source=root.CommandZh.read(row), pos=root.CommandZh.locate(row,source,up.length);
      const ctx=contextOf(source.slice(0,pos),source.slice(pos));
      if (ctx) openPopup(ctx); else closePopup();
      return !popup.hidden;
    }
    // wrap=off：只量当前行的前缀，不把几千行正文塞进会折行的镜像节点。
    function caretRect(pos=input.selectionStart) {
      const cs=getComputedStyle(input), base=input.getBoundingClientRect(), text=input.value;
      const span=document.createElement('span');
      span.style.cssText='position:fixed;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none';
      span.style.font=cs.font; span.style.letterSpacing=cs.letterSpacing; span.style.tabSize=cs.tabSize;
      span.textContent=text.slice(rowStart(text,pos),pos);
      input.parentElement.appendChild(span);
      const width=span.getBoundingClientRect().width;
      span.remove();
      const line=lineNumber(pos)-1, height=parseFloat(cs.lineHeight)||20;
      return {x:base.left+parseFloat(cs.paddingLeft)+width-input.scrollLeft,
        y:base.top+parseFloat(cs.paddingTop)+line*height-input.scrollTop,height};
    }
    function revealCaret(pos) {
      const r=input.getBoundingClientRect(), {x,y,height}=caretRect(pos);
      const right=r.left+input.clientWidth-3, bottom=r.top+input.clientHeight;
      if (y<r.top) input.scrollTop+=y-r.top;
      else if (y+height>bottom) input.scrollTop+=y+height-bottom;
      if (x<r.left) input.scrollLeft+=x-r.left-10;
      else if (x>right) input.scrollLeft+=x-right+10;
      syncScroll();
    }
    function placePopup() {
      const {x,y,height}=caretRect(), gap=5, pad=8;
      const bounds=input.getBoundingClientRect();
      const above=y-gap-Math.max(bounds.top,pad), below=Math.min(bounds.bottom,innerHeight-pad)-y-height-gap;
      popup.style.maxHeight='';
      const down=below>=popup.offsetHeight || below>=above;
      popup.style.maxHeight=Math.min(390,Math.max(88,down?below:above))+'px';
      popup.style.left=Math.max(pad,Math.min(x,bounds.right-popup.offsetWidth,innerWidth-popup.offsetWidth-pad))+'px';
      const top=down?y+height+gap:y-gap-popup.offsetHeight;
      popup.style.top=Math.max(pad,Math.min(top,innerHeight-popup.offsetHeight-pad))+'px';
    }
    function selectLine(n) {
      const idx=Math.max(0,Math.min(starts.length-1,n-1)), pos=starts[idx];
      input.focus({preventScroll:true}); input.setSelectionRange(pos,pos+painted[idx].length);
      revealCaret(pos); setActive(idx+1);
    }
    function moveLine(dir) {
      if (readOnly) return;
      const text=input.value, st=position(), first=rowStart(text,st.start);
      const last=rowEnd(text,Math.max(st.start,st.end-1));
      if (dir<0 ? !first : last===text.length) return;
      const a=dir<0?rowStart(text,first-1):last+1, b=dir<0?first-1:rowEnd(text,a);
      const block=text.slice(first,last), other=text.slice(a,b), delta=dir*(other.length+1);
      const moved=dir<0 ? block+'\n'+other : other+'\n'+block;
      replaceRange(Math.min(a,first),Math.max(last,b),moved,{...st,start:st.start+delta,end:st.end+delta});
    }
    const SAY_RE = /^(\[[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\ \.\,\(\)]+\]([<〈][^>〉]+[>〉])?:)([^\\"])+$/;
    function splitLine() {
      if (readOnly) return false;
      const s = input.selectionStart;
      const lineStart = rowStart(input.value,s);
      const lineEndRaw = input.value.indexOf('\n', s);
      const lineEnd = lineEndRaw < 0 ? input.value.length : lineEndRaw;
      const line = input.value.slice(lineStart, lineEnd);
      const m = line.match(SAY_RE);
      if (!m) return false;
      if (s!==input.selectionEnd) return false;
      const auto = (() => { try { return localStorage.getItem('mw.auto_periods') === '1'; } catch { return false; } })();
      const prev=auto && s>lineStart ? input.value[s-1] : '';
      const from=s-Number(/[,，;；]/.test(prev));
      const ins=(from<s || /[\w\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(prev)?'。':'')+'\n'+m[1];
      const end=from+ins.length;
      replaceRange(from,s,ins,{...position(),start:end,end});
      return true;
    }
    function syncSearch() {
      searchQ=findbar.querySelector('#rglFindQ').value;
      searchRe=findbar.querySelector('#rglRegex').checked;
      lineRanges();
    }
    function nextHit(back) {
      return back ? hits.findLast(r=>r.start<input.selectionStart) || hits.at(-1)
        : hits.find(r=>r.start>=input.selectionEnd) || hits[0];
    }
    function doFind(back) {
      syncSearch();
      const hit=nextHit(back);
      if (!hit) { refresh(); if (searchQ) root.toast?.(invalidSearch?'正则表达式无效':'没有找到匹配'); return; }
      input.setSelectionRange(hit.start,hit.end);
      hitCur=hits.indexOf(hit);
      updateActiveLine(); refresh(); revealCaret(hit.start);
    }
    function replaceOne(all) {
      if (readOnly) return;
      syncSearch();
      if (!hits.length) { if (searchQ) root.toast?.(invalidSearch?'正则表达式无效':'没有找到匹配'); return; }
      const replacement=findbar.querySelector('#rglFindR').value.replace(/\\n/g,'\n').replace(/\\t/g,'\t');
      const st=position(), text=input.value;
      const selection=hits.find(h=>h.start===st.start && h.end===st.end);
      const matches=all ? hits : [selection || nextHit(false)];
      const start=matches[0].start, end=matches.at(-1).end;
      let last=start, caret=st.start, out='';
      for (const hit of matches) {
        const rep=searchRe ? replacement.replace(/\$(\d+)/g,(_,n)=>hit.captures[n-1]??'') : replacement;
        out+=text.slice(last,hit.start)+rep;
        if (hit.end<=st.start) caret+=rep.length-(hit.end-hit.start);
        else if (hit.start<st.start) caret=start+out.length;
        last=hit.end;
      }
      if (!all) caret=start+out.length;
      replaceRange(start,end,out,{...st,start:caret,end:caret},false);
      if (all) root.toast?.(`已替换 ${matches.length} 处`); else revealCaret(caret);
    }
    function openFind() {
      closePopup(); hideHint();
      const sel = input.value.slice(input.selectionStart, input.selectionEnd);
      if (sel && sel.indexOf('\n') < 0) findbar.querySelector('#rglFindQ').value = sel;
      findbar.hidden = false;
      const q = findbar.querySelector('#rglFindQ');
      syncSearch(); refresh(); q.focus(); q.select();
    }
    function closeFind() { findbar.hidden=true; searchQ=''; refresh(); input.focus({preventScroll:true}); revealCaret(); }

    // 官方 RGLRightClick：12 项菜单
    let ctxMenu = document.querySelector('#rglCtxMenu');
    if (!ctxMenu) {
      ctxMenu = document.createElement('div');
      ctxMenu.className = 'rgl-popup rgl-ctx'; ctxMenu.id = 'rglCtxMenu'; ctxMenu.hidden = true;
      document.body.appendChild(ctxMenu);
    }
    const CTX_ITEMS = [
      ['复制', 'Ctrl+C', () => { input.focus(); document.execCommand('copy'); }],
      ['粘贴', 'Ctrl+V', async () => { try { const t = await navigator.clipboard.readText(); if (t && alive()) replaceSelection(t); } catch (err) { root.toast && root.toast('浏览器不允许直接读取剪贴板，请按 Ctrl+V', 'warn'); } }],
      ['剪切', 'Ctrl+X', () => { input.focus(); document.execCommand('cut'); }],
      ['全选', 'Ctrl+A', () => { input.focus(); input.select(); }], ['—'],
      ['撤回', 'Ctrl+Z', () => applyHistory(-1)], ['重做', 'Ctrl+Y', () => applyHistory(1)], ['—'],
      ['上移', 'Alt+↑', () => moveLine(-1)], ['下移', 'Alt+↓', () => moveLine(1)],
      ['拆分', 'Alt+回车', () => splitLine()], ['—'],
      ['保存', 'Ctrl+S', () => root.saveProject && root.saveProject()],
      ['刷新', 'Ctrl+R', () => { load(); root.toast && root.toast('已从项目重新载入剧本'); }],
      ['查找替换', 'Ctrl+F', () => openFind()],
    ];
    function lineAtMouseEvent(e) {
      if (!e || typeof e.clientY !== 'number') return activeLine || 1;
      const rect = input.getBoundingClientRect();
      const cs = getComputedStyle(hl);
      const padTop = parseFloat(cs.paddingTop) || 8;
      const lh = parseFloat(cs.lineHeight) || 20;
      const relY = e.clientY - rect.top + input.scrollTop - padTop;
      return Math.max(1, Math.min(starts.length, Math.floor(relY / lh) + 1));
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
      closePopup();
      ctxLine = lineAtMouseEvent(e);
      if (input.selectionStart === input.selectionEnd) {
        setActive(ctxLine);
      }
      const info = root.Stage?.resolveLineFrame ? root.Stage.resolveLineFrame(ctxLine) : { seg: null, frame: 0, exact: false };
      const fps = root.S?.tl?.fps || 30;
      const timeMeta = info.seg
        ? `${info.exact ? '' : `延续第 ${info.seg.line} 行 · `}句首帧 ${Math.round(info.start ?? info.frame)} · 整句预览帧 ${Math.round(info.frame)} · ${root.fmtTime ? root.fmtTime(info.frame, fps) : ''}`
        : '暂无画面段';
      ctxMenu.innerHTML = `
        <div class="rgl-ctx-preview" role="button" tabindex="0" title="点击固定预览第 ${ctxLine} 行的整句画面（定位时从句首开始）">
          <canvas class="lp-canvas" width="288" height="162"></canvas>
          <div class="rgl-ctx-meta"><b>第 ${ctxLine} 行整句画面</b><span>${esc(timeMeta)}</span></div>
        </div>
        <button data-ci="previewFrame">预览 / 定位到舞台<span>Alt+P</span></button>
        <div class="rgl-sep"></div>
        ${CTX_ITEMS.map((it) => it[0] === '—'
          ? '<div class="rgl-sep"></div>'
          : `<button data-ci="${CTX_ITEMS.indexOf(it)}">${esc(it[0])}<span>${esc(it[1])}</span></button>`).join('')}`;
      if (readOnly) for (const b of ctxMenu.querySelectorAll('button[data-ci]')) {
        const item=CTX_ITEMS[+b.dataset.ci];
        if (item && !['复制','全选','查找替换'].includes(item[0])) b.disabled=true;
      }
      ctxMenu.onkeydown=ev=>{
        const buttons=Array.from(ctxMenu.querySelectorAll('button:enabled'));
        const i=buttons.indexOf(ev.target);
        if (ev.key==='Escape') { ctxMenu.hidden=true; input.focus({preventScroll:true}); }
        else if (ev.key==='ArrowDown' || ev.key==='ArrowUp') {
          const next=ev.key==='ArrowDown' ? i+1 : (i<=0 ? buttons.length-1 : i-1);
          buttons[next%buttons.length].focus();
        } else if (ev.key==='Enter' || ev.key===' ') {
          ev.stopPropagation();
          if (i>=0) return;
          ev.target.click();
        } else return;
        ev.preventDefault(); ev.stopPropagation();
      };
      ctxMenu.hidden = false;
      drawCtxPreview();
      const mr = ctxMenu.getBoundingClientRect();
      ctxMenu.style.left = Math.max(8, Math.min(e.clientX, window.innerWidth - mr.width - 8)) + 'px';
      ctxMenu.style.top = Math.max(8, Math.min(e.clientY, window.innerHeight - mr.height - 8)) + 'px';
      const triggerPreview = (ev) => {
        ev.preventDefault();
        const line = ctxLine || activeLine || 1;
        ctxMenu.hidden = true;
        showLinePreview(e, line, { pinned: true, playVoice: true });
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
          playVoice: !!opts.playVoice,
          onClose: clearPreviewGutter,
        });
      }
    }
    function hideLinePreview(force) {
      if (previewPinned && !force) return;
      root.Stage?.hideLinePreview?.();
      clearPreviewGutter();
    }

    input.addEventListener('beforeinput',e=>{
      closePopup();
      if (e.inputType==='historyUndo' || e.inputType==='historyRedo') {
        e.preventDefault(); applyHistory(e.inputType==='historyUndo'?-1:1);
      } else if (!histTimer && !e.isComposing) snapshot();
    });
    input.addEventListener('compositionstart',()=>{ closePopup(); snapshot(); });
    input.addEventListener('input',e=>{ if (!e.isComposing) { scheduleHistory(); commit(); } refresh(); updateActiveLine(); });
    input.addEventListener('compositionend',()=>{ scheduleHistory(); commit(); refresh(); updateActiveLine(); });
    input.addEventListener('scroll',()=>{ syncScroll(); if (!popup.hidden) placePopup(); });
    input.addEventListener('blur',closePopup);
    input.addEventListener('keyup',updateActiveLine);
    input.addEventListener('click',()=>{ updateActiveLine(); closePopup(); ctxMenu.hidden=true; });
    input.addEventListener('contextmenu',openCtx);
    function handleKey(e) {
      if (e.defaultPrevented || e.isComposing || e.keyCode===229) return false;
      const mod=e.ctrlKey || e.metaKey, k=String(e.key).toLowerCase();
      if (popupKey(e)) return true;
      if (e.key==='Escape' && !findbar.hidden && ctxMenu.hidden) { closeFind(); e.preventDefault(); e.stopPropagation(); return true; }
      if (!ctxMenu.hidden) { ctxMenu.hidden=true; if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); return true; } }
      if (!mod && !e.altKey && !e.shiftKey && (e.key==='Tab' || e.key==='Decimal' || (e.key==='.' && e.location===3))) {
        if (!tryTab()) return false;
      } else if (mod && k==='f') openFind();
      else if (mod && k==='g') {
        const total=starts.length;
        root.native.prompt(`跳转到第几行（1 ~ ${total}）：`,String(activeLine||1),'跳转行').then(ans=>{
          const target=Math.min(total,parseInt(ans,10));
          if (alive() && target>0) { editor.setLine(target); selectLine(target); }
        });
      } else if (readOnly) return false;
      else if (mod && (k==='z' || k==='y')) applyHistory(k==='z' && !e.shiftKey ? -1 : 1);
      else if (e.altKey && k==='f10') rail.querySelector('[tabindex="0"]').focus();
      else if (e.altKey && (k==='arrowup' || k==='arrowdown')) moveLine(k==='arrowup'?-1:1);
      else if (e.altKey && k==='enter') { if (!splitLine()) return false; }
      else if (mod && k==='s') root.saveProject?.();
      else if (mod && k==='r') { const st=position(); load(); restore(st); updateActiveLine(); root.toast?.('已从项目重新载入剧本'); }
      else if (e.altKey && k==='p') {
        const r=caretRect();
        showLinePreview({clientX:r.x,clientY:r.y+r.height},activeLine||1,{pinned:true});
      } else return false;
      e.preventDefault(); e.stopPropagation(); return true;
    }
    input.addEventListener('keydown',handleKey);
    // 提示放在滚动栏之外，小窗口滚到最后一项时也不裁字。
    function showHint(button) {
      const rect=button.getBoundingClientRect(), parent=hint.parentElement.getBoundingClientRect();
      hint.firstElementChild.textContent=button.getAttribute('aria-label');
      const key=button.getAttribute('aria-keyshortcuts');
      hint.lastElementChild.hidden=!key;
      hint.lastElementChild.textContent=key?.replace('Control','Ctrl')||'';
      hint.hidden=false;
      hint.style.top=Math.max(3,Math.min(parent.height-hint.offsetHeight-4,rect.top-parent.top+(rect.height-hint.offsetHeight)/2))+'px';
    }
    function hideHint() { hint.hidden=true; }
    rail.addEventListener('pointerover',e=>{
      const b=e.target.closest('button');
      if (b && e.pointerType!=='touch') showHint(b); else hideHint();
    });
    rail.addEventListener('pointerleave',hideHint);
    rail.addEventListener('focusout',hideHint);
    rail.addEventListener('scroll',()=>{
      if (rail.contains(document.activeElement) && document.activeElement.matches(':focus-visible')) showHint(document.activeElement);
      else hideHint();
    });
    rail.addEventListener('focusin',e=>{
      for (const b of tools) b.tabIndex=b===e.target?0:-1;
      showHint(e.target);
    });
    rail.addEventListener('mousedown',e=>{ if (e.target.closest('button')) e.preventDefault(); });
    rail.addEventListener('keydown',e=>{
      const i=tools.indexOf(e.target), key=e.key;
      if (i<0 || e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && ['z','y','f','s'].includes(key.toLowerCase())) { handleKey(e); return; }
      if (key==='Enter' || key===' ') { e.stopPropagation(); return; }
      if (key==='Escape') input.focus({preventScroll:true});
      else if (key==='Home' || key==='End') tools[key==='Home'?0:tools.length-1].focus();
      else if (key==='ArrowDown' || key==='ArrowUp') tools[(i+tools.length+(key==='ArrowDown'?1:-1))%tools.length].focus();
      else return;
      e.preventDefault(); e.stopPropagation();
    });
    function openSoundStudio(currentOnly=false){
      const st=position(),first=lineNumber(st.start),last=currentOnly?first:lineNumber(Math.max(st.start,st.end-1));
      root.SoundStudio.open(first,last,(raw,map)=>{
        if(!alive())return;
        const view=root.CommandZh.showScript(raw),rows=view.split('\n');
        const offset=pos=>{
          const i=lineNumber(pos)-1,j=map.get(i+1)-1;
          let col=pos-starts[i];
          const old=root.SoundMagic.split(input.value.slice(starts[i],rowEnd(input.value,pos))),next=root.SoundMagic.split(rows[j]);
          if(old&&next&&col>=old.prefix.length)col+=next.prefix.length-old.prefix.length;
          return (j?rows.slice(0,j).join('\n').length+1:0)+Math.min(col,rows[j]?.length||0);
        };
        const moved={...st,start:offset(st.start),end:offset(st.end)};
        moved.top+=(map.get(first)-first)*(parseFloat(getComputedStyle(input).lineHeight)||20);
        const back=new Map([...map].map(([old,next])=>[next,old]));
        replaceRange(0,input.value.length,view,moved,true,{forward:n=>map.get(n),back:n=>back.get(n)});
      });
    }
    rail.addEventListener('click',e=>{
      const b=e.target.closest('button[data-ract]');
      if (!b || readOnly || b.getAttribute('aria-disabled')==='true') return;
      hideHint(); closePopup();
      const a=b.dataset.ract;
      if(a==='templates'||a==='dialogue')openShow(a);
      else if (a==='find') openFind();
      else if (a === 'save') root.saveProject && root.saveProject();
      else if (a === 'undo') applyHistory(-1);
      else if (a === 'redo') applyHistory(1);
      else if (a === 'preview') {
        // 普通模式没有独立播放窗；借用专业模式的舞台播放
        root.setMode('pro');
        if (root.S.mode==='pro' && !root.S.playing) root.play();
      }
      else if(a==='magic')openSoundStudio();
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
      e.preventDefault(); e.stopPropagation(); showLinePreview(e, +ln.dataset.line, { pinned: true, playVoice: true });
    });
    gutter.addEventListener('mousemove', (e) => {
      if (previewPinned) return;
      const ln = e.target.closest('.ln');
      if (!ln || +ln.dataset.line !== previewLineNo) hideLinePreview(false);
    });
    gutter.addEventListener('mouseleave', () => hideLinePreview(false));

    // 查找条：Enter 下一处、Shift+Enter 上一处。批量替换必须明确点击，不让快捷键误改全文。
    // 查找栏与编辑器同生共灭；不在 body 上保留已经切走的集。
    findbar.onclick = (ev) => {
      const b = ev.target.closest('[data-ract]');
      if (!b) return;
      const a = b.dataset.ract;
      if (a === 'findNext') doFind(false);
      else if (a === 'replace') replaceOne(false);
      else if (a === 'replaceAll') replaceOne(true);
      else if (a === 'findClose') closeFind();
    };
    const listen={signal:events.signal};
    findbar.addEventListener('keydown',ev=>{
      if (ev.isComposing || ev.keyCode===229) return;
      if (ev.key==='Escape') closeFind();
      else if (ev.key==='Enter' && ev.target.matches('#rglFindQ,#rglFindR')) doFind(ev.shiftKey);
      else return;
      ev.preventDefault(); ev.stopPropagation();
    },listen);
    findbar.addEventListener('input',()=>{ if (!findbar.hidden) { syncSearch(); refresh(); } },listen);
    for (const el of findbar.querySelectorAll('#rglFindR,[data-ract="replace"],[data-ract="replaceAll"]')) el.disabled=readOnly;

    // 官方星标：只给角色表 Voice != NA 的对话行加 {*}
    function addAsterisk() {
      snapshot();
      const lines = input.value.split('\n');
      let add = 0, miss = 0;
      const rows = charRows();
      const next = lines.map((line) => {
        const m = line.match(/^\[([^\]]+)\](?:[<〈][^>〉]+[>〉])*\\?[:：](.*)$/);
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
      replaceRows(next.join('\n'));
      root.toast && root.toast(add ? `添加语音合成标记 ${add} 个${miss ? `；${miss} 行角色未定义` : ''}` : '没有可添加标记的角色', add ? 'ok' : 'warn');
    }
    function delAsterisk() {
      snapshot();
      let n = 0;
      const value = input.value.replace(/\{\*\}/g, () => { n++; return ''; }).replace(/\{\*;[^}]*\}/g, () => { n++; return ''; });
      replaceRows(value);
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
        activeLine=Math.max(1,Math.min(starts.length,Math.trunc(Number(n))||1));
        refresh();
        const lh=parseFloat(getComputedStyle(input).lineHeight)||20, pos=starts[activeLine-1];
        input.setSelectionRange(pos,pos); input.scrollLeft=0;
        input.scrollTop=Math.max(0,(activeLine-5)*lh); syncScroll();
        const gl = gutter.querySelector(`.ln[data-line="${activeLine}"]`);
        if (gl) { gl.classList.add('flash'); setTimeout(() => gl.classList.remove('flash'), 650); }
      },
      getLine: () => activeLine,
      handleKey,
      keepView: () => {
        const state=position(), focused=document.activeElement;
        closePopup(); ctxMenu.hidden=true; hideHint();
        return () => {
          restore(state,focused===input);
          if (focused!==input && host.contains(focused)) focused.focus({preventScroll:true});
        };
      },
      destroy: () => {
        events.abort(); languageOff(); unsubscribe?.(); assetOff?.(); modeOff?.(); clearTimeout(histTimer);
        cancelAnimationFrame(ctxRedrawRAF); hideLinePreview(true);
        if (editor?.input===input) {
          closePopup(); popup.onmousedown=null; findbar.onclick=null;
          findbar.hidden=ctxMenu.hidden=true; ctxMenu.onkeydown=null; ctxMenu.replaceChildren(); editor=null;
        }
        host.replaceChildren();
      },
    };
    const languageOff = root.on('command-language', () => {
      if (!alive()) return;
      closePopup();
      snapshot();
      root.CommandZh.switchInput(input,readOnly?String(opts.value):root.S.doc.rgl);
      hist=hist.map(state=>{
        const value=root.CommandZh.showScript(root.CommandZh.readScript(state.value));
        return {...root.CommandZh.mapSelection(state.value,value,state),value};
      });
      refresh(); syncScroll();
    });
    const assetOff = root.on('asset-loaded', () => {
      if (!ctxMenu.hidden && !ctxRedrawRAF) {
        ctxRedrawRAF = requestAnimationFrame(() => { ctxRedrawRAF = 0; drawCtxPreview(); });
      }
    });
    const modeOff=root.on('mode',()=>{
      if (root.S.mode!=='normal') { closePopup(); hideHint(); ctxMenu.hidden=findbar.hidden=true; searchQ=''; }
    });
    const unsubscribe=root.on('doc',change=>{
      if(change?.workspace&&alive()&&!readOnly){hist=[];hpos=-1;clearTimeout(histTimer);load();return;}
      if (alive() && host.offsetParent && !readOnly && document.activeElement!==input && root.CommandZh.source(input)!==root.S.doc?.rgl) load();
    });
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
    COMMAND_DOCS,
    docForItem,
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