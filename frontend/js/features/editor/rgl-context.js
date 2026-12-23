/* Layer: feature (editor)
 * Responsibility: TAE/Tab 补全上下文解析（对齐官方 parse_up_down_stream）：按光标前后文本判定 command/角色/差分/互动/特效/定时/全局声音等约 30 个上下文分支。
 * Depends on: 注入 { MW }；调用时读取 MW.SoundMagic / MW.ShowSyntax / MW.S.perfCatalog / MW.S.doc。
 * Exposes: MW.Features.Editor.createRglContext(ctx) -> { contextOf }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Editor = MW.Features.Editor || {};

  function createRglContext(ctx = {}) {
    const root = ctx.MW || MW;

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
        if (k === 'interactive_exit_method_default') return { type: 'exit_met' };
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

    return { contextOf };
  }

  MW.Features.Editor.createRglContext = createRglContext;
})();
