/* 系统容器：不走时间轴、按算法持续生效的系统设置。每个面板对应剧本里的一行系统指令。
 * 这里只放纯数据和换算：面板定义、系统默认值、剧本行的生成与解析。
 * 界面在 containers.js，互动面板的示意预览在 features/stage/interactive-preview.js。
 * 写回剧本的始终是内核的英文指令；中文等显示语言由 CommandZh 在编辑器里映射。 */
(function (MW) {
  'use strict';
  const num = (key, name, def, min, max, step, doc) => ({ key, name, type: 'number', default: def, min, max, step: step ?? 1, doc: doc || '' });
  const pick = (key, name, def, options, doc) => ({ key, name, type: 'enum', default: def, options, doc: doc || '' });
  const chars = (key, name, def, doc) => ({ key, name, type: 'characters', default: def, doc: doc || '' });
  const fromEntries = (params, pickValue = (p) => p.default) => Object.fromEntries(params.map((p) => [p.key, pickValue(p)]));
  const str = (v) => (v == null ? '' : String(v));

  const CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const seatsName = (n) => (n === 2 ? '双人' : CN[n] + '人');
  // 与内核 interactive::MAX_INTERACTIVE_SEATS 一致。
  const MAX_SEATS = 10;

  /* ---------- 互动：座位与发言切换 ---------- */
  // 默认值与内核 InteractiveConfig::default() 一一对应；tools/contract_review.py 对照检查，两边要一起改。
  const IV = (host) => [
    pick('major', host ? '主角侧' : '首位站位', 'left', [['left', '左'], ['right', '右']],
      host ? '主角固定站在哪一侧，来客在另一侧轮换' : '第一个开口的角色站在哪一侧，其余座位从这一侧排向另一侧'),
    pick('layout', '站位阵型', 'linear', [['linear', '线性（兼容旧工程）'], ['arc', '弧形透视（3–5人）'], ['two_row', '双排交错（6–8人）'], ['court', '三阶扇形（9–10人）']],
      '多人站位排布：弧形/双排/三阶会自动错落景深与缩放，避免 6–10 人重叠'),
    pick('weaken', '未发言时', 'dim', [['dim', '变暗'], ['opacity', '半透明'], ['blur', '模糊'], ['exit', '退场'], ['none', '保持原样']],
      '不说话的角色怎么退后待命'),
    num('rate', '弱化幅度', 65, 0, 100, 1, '0 到 100，越大越明显'),
    num('dur', '切换时长', 15, 0, 600, 1, '发言权交接的过渡帧数'),
    num('back', '后退距离', 45, 0, 300, 1, '未发言者向舞台外侧后退的像素'),
    num('down', '下沉距离', 30, 0, 300, 1, '未发言者向下沉的像素'),
    num('in_dur', '入场时长', 15, 0, 600, 1, '新角色滑入的帧数'),
    num('out_dur', '退场时长', 15, 0, 600, 1, '让位或清场时滑出的帧数'),
    num('dist', '滑入距离', 64, 0, 400, 1, '入场时从多远的地方滑进来'),
  ];
  const HOST = () => chars('host', '主角角色', '', '留空时，第一个开口的角色自动成为主角');

  function pairs(text) {
    const out = {};
    for (const piece of String(text || '').split(',')) {
      const i = piece.indexOf('=');
      if (i > 0 && !(piece.slice(0, i) in out)) out[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
    }
    return out;
  }
  function parseIv(line) {
    const m = /^<interactive(?::([\w-]+))?(?::([\w-]+))?>:(.*)$/i.exec(String(line || '').trim());
    if (!m) return null;
    return { base: (m[1] || '').toLowerCase(), action: (m[2] || '').toLowerCase(), body: m[3].trim() };
  }
  const splitList = (text) => String(text || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const splitSpace = (text) => String(text || '').match(/"(?:[^"\\]|\\.)*"|\S+/g) || [];
  // 附加参数/指令：系统自带的参数优先，同名的自定义项会被剔除，避免和系统参数冲突。
  function cleanExtra(extra, blocked, { sep = ',', requireEquals = false } = {}) {
    const block = new Set(blocked);
    const tokens = sep === ',' ? splitList(extra) : splitSpace(extra);
    return tokens.filter((tok) => {
      if (requireEquals && !/[=＝]/.test(tok)) return false;
      const key = tok.split(/[=＝]/)[0].trim();
      return key && !block.has(key) && !block.has(key.toLowerCase());
    }).join(sep);
  }
  function extraFromTokens(text, blocked, sep = ',') {
    const block = new Set(blocked);
    const tokens = sep === ',' ? splitList(text) : splitSpace(text);
    return tokens.filter((tok) => {
      const key = tok.split(/[=＝]/)[0].trim();
      return key && !block.has(key) && !block.has(key.toLowerCase());
    }).join(sep);
  }

  // 互动总设置：<互动:设置>:同场单席制 / 同场双席制。默认同场单席制（老互动模式）。
  function seatSetting() {
    const params = [pick('system', '同场席位制', 'single', [['single', '同场单席制（老互动模式，默认）'], ['double', '同场双席制（多座位新互动模式）']], '默认同场单席制；切换后对之后的互动生效')];
    return {
      id: 'interactive.settings', group: 'interactive',
      name: '互动席位制',
      doc: '同场单席制＝老互动模式（左右两席，每句只排第一个有立绘的说话者）；同场双席制＝无图角色屏蔽、有一个有立绘角色就能开场、第一位保留预设位置、新角色按座位锚点入座（N 人交替）。默认同场单席制。',
      params,
      defaults: () => fromEntries(params),
      lineOf: (v) => `<interactive:settings>:${v.system === 'double' ? 'double' : 'single'}`,
      paramsOf: async (line) => {
        const p = parseIv(line);
        if (!p || p.base !== 'settings' || p.action) return null;
        const b = p.body.toLowerCase();
        if (b === 'double' || b.includes('double') || b.includes('双席')) return { system: 'double' };
        if (b === 'single' || b.includes('single') || b.includes('单席')) return { system: 'single' };
        return null;
      },
    };
  }

  function interactive(host, seats) {
    const cmd = host ? 'host' : seats === 2 ? 'turn' : 'turn' + seats;
    const params = host ? [HOST(), ...IV(true)] : IV(false);
    const keys = params.map((p) => p.key);
    const reserved = ['on', 'off', 'double', 'single', 'mode', 'settings', 'set'];
    // 附加参数里写中文参数名也按系统参数处理（不与系统自带冲突）。
    const blocked = [...keys, ...reserved, '首位站位', '主角侧', '主角角色', '主角', '模式',
      '弱化', '弱化速度', '切换时长', '后退距离', '下沉距离', '入场时长', '退场时长', '滑入距离'];
    return {
      id: 'interactive.' + cmd, group: 'interactive', preview: { host, seats }, extra: true,
      name: (host ? '主角模式' : seatsName(seats) + '交替') + '设置与预览',
      doc: (host
        ? '主角常驻主侧，其他角色在对侧轮换。'
        : `${seatsName(seats)}各有固定座位：说话的人在前排高亮，其余退后待命；满座时最久没发言的人让位。`)
        + '同场单席制（默认）走老互动两席规则；同场双席制：无图说话者不占座，有立绘即可开场，第一位保留预设位置，新加入按座位锚点。',
      params,
      defaults: () => fromEntries(params),
      // 新用户语法：<互动:双人交替>:开 / :关 / <互动:双人交替:设置>:首位站位=左,…
      lineOf: (values, extra = '') => {
        const kept = params.filter((p) => str(values[p.key]) !== '' && str(values[p.key]) !== str(p.default))
          .map((p) => `${p.key}=${values[p.key]}`);
        const custom = cleanExtra(extra, blocked);
        if (custom) kept.push(custom);
        return kept.length ? `<interactive:${cmd}:settings>:${kept.join(',')}` : `<interactive:${cmd}>:on`;
      },
      paramsOf: async (line) => {
        const p = parseIv(line);
        if (!p) return null;
        const defaults = fromEntries(params);
        if (!p.base) {
          const kv = pairs(p.body);
          if ((kv.mode || '').toLowerCase() !== cmd) return null;
          delete kv.mode;
          return { ...defaults, ...kv };
        }
        if (p.base !== cmd) return null;
        if (p.action && p.action !== 'settings') return null;
        if (!p.action && /^(?:off|关)$/i.test(p.body)) return null;
        if (!p.action && /^(?:on|开|)$/i.test(p.body)) return defaults;
        return { ...defaults, ...pairs(p.body) };
      },
      extraOf: (line) => {
        const p = parseIv(line);
        if (!p || p.base !== cmd) return '';
        if (p.action && p.action !== 'settings') return '';
        if (!p.action && /^(?:on|off|开|关|)$/i.test(p.body)) return '';
        return extraFromTokens(p.body, blocked);
      },
    };
  }

  /* ---------- 声音：全局变声与节奏音 ---------- */
  const magic = () => MW.SoundMagic || { presets: {}, beats: [], quote: (s) => s, resolve: () => [] };
  // 同时认中简与英文原生写法；英文参数由 SoundMagic.parse 归一成简中再解析。
  const GLOBAL = (kind) => new RegExp('^\\s*<(?:全局\\s*[:：]\\s*' + kind + '|global\\s*[:：]\\s*' + (kind === '音效魔术' ? 'soundmagic' : 'beat') + ')\\s*[=＝]\\s*([^<>]+)>\\s*$', 'iu');

  function voice() {
    const names = () => Object.keys(magic().presets).filter((n) => n !== '原声');
    const params = [
      pick('name', '变声预设', '机器人', names().map((n) => [n, n]).concat([['关闭', '关闭（恢复原声）']]), '换一种变声会带进它自己的预设值'),
      num('mix', '强度', 90, 0, 100, 1, '0 到 100'),
      num('pitch', '音高', 0, -12, 12, 1, '半音，负数更低沉'),
      num('echo', '回声', 8, 0, 90, 1, '0 到 90'),
      num('count', '持续句数', 0, 0, 99999, 1, '0 表示一直生效，直到下一条全局变声'),
    ];
    // 系统预设值 = 当前变声自带的那一组（强度、音高、回声），句数不限。
    const preset = (name) => magic().presets[name] || [90, 0, 8, ''];
    const blocked = ['强度', '音高', '回声', '句数'];
    return {
      id: 'sound.voice', group: 'sound', extra: true,
      name: '全局变声', doc: '从下一句起，不分角色地改变对白录音。系统预设值就是各个变声自带的强度、音高与回声。',
      params,
      defaults: (values) => {
        const name = values && magic().presets[values.name] ? values.name : params[0].default;
        const [mix, pitch, echo] = preset(name);
        return { name, mix, pitch, echo, count: 0 };
      },
      // 切换变声时把它的预设值一起带进来，避免「选了空灵呼唤却还是机器人的参数」。
      cascade: (values, key) => {
        if (key !== 'name' || values.name === '关闭') return null;
        const [mix, pitch, echo] = preset(values.name);
        return { mix, pitch, echo };
      },
      lineOf: (v, extra = '') => {
        const custom = cleanExtra(extra, blocked, { sep: ' ' });
        return `<全局:音效魔术=${v.name === '关闭' ? '关闭'
          : `${magic().quote(v.name)} 强度=${v.mix} 音高=${v.pitch} 回声=${v.echo}${+v.count ? ` 句数=${v.count}` : ''}`}${custom ? ' ' + custom : ''}>`;
      },
      paramsOf: async (line) => {
        const m = GLOBAL('音效魔术').exec(String(line).trim());
        if (!m) return null;
        const [rule] = magic().resolve('音效魔术', m[1]);
        // 组合预设与自定义预设由音效魔术面板管理，这里不拆开改写。
        if (!rule || rule.preset) return null;
        return { name: rule.name === '原声' ? '关闭' : rule.name, mix: rule.mix, pitch: rule.pitch, echo: rule.echo, count: rule.count || 0 };
      },
      extraOf: (line) => {
        const m = GLOBAL('音效魔术').exec(String(line).trim());
        return m ? extraFromTokens(splitSpace(m[1]).slice(1).join(' '), blocked, ' ') : '';
      },
    };
  }

  function beat() {
    const names = () => (magic().beatNames ? magic().beatNames() : magic().beats.filter((n) => n !== '关闭'));
    const params = [
      pick('name', '节奏音', '哒哒哒', names().map((n) => [n, n]).concat([['关闭', '关闭']]), ''),
      num('every', '每几轮播放一次节奏音', 1, 1, 999, 1, '以几句有效对白为一轮（每隔多少句播放一次节奏音；1=每句都响）'),
      num('first', '从第几句开始', 1, 1, 999, 1, '每轮从第几句开始响，不能大于「每几轮播放一次节奏音」'),
      num('gap', '间距', 102, 45, 380, 1, '节奏音里相邻字音的间隔毫秒'),
      num('tone', '音高', 0, -12, 12, 1, '偏移半音，负数更低沉'),
      num('volume', '音量', 62, 0, 100, 1, '0 到 100'),
      pick('mode', '模式', '空白', [['替换', '替换（只播节奏，原录音静音）'], ['叠加', '叠加（保留原录音并叠加节奏）'], ['空白', '空白（保留原录音，只补没录音的句子）']], '遇到原有录音时怎么办'),
    ];
    const blocked = ['每几轮播放一次节奏音', '从第几句开始', '每', '首', '间距', '音高', '音量', '模式', '句数'];
    return {
      id: 'sound.beat', group: 'sound', extra: true,
      name: '节奏音', doc: '按有效对白的句序触发一段程序合成的节奏声。系统预设值是不改变原对白的「空白」模式。',
      params,
      defaults: () => ({ ...fromEntries(params), first: 1 }),
      // 「从第几句开始」默认等于「每几轮播放一次节奏音」；周期改了，起始句原来也等于旧周期的话跟着改，否则只收到不超过周期。
      cascade: (values, key, prev) => {
        if (key !== 'every') return null;
        const every = Math.max(1, +values.every || 1);
        const wasSame = !prev || +prev.first === +prev.every;
        return { first: Math.min(wasSame ? every : Math.max(1, +values.first || 1), every) };
      },
      lineOf: (v, extra = '') => {
        const custom = cleanExtra(extra, blocked, { sep: ' ' });
        return `<全局:节奏音=${v.name === '关闭' ? '关闭'
          : `${magic().quote(v.name)} 每几轮播放一次节奏音=${v.every} 从第几句开始=${v.first} 间距=${v.gap} 音高=${v.tone} 音量=${v.volume} 模式=${v.mode}`}${custom ? ' ' + custom : ''}>`;
      },
      paramsOf: async (line) => {
        const m = GLOBAL('节奏音').exec(String(line).trim());
        if (!m) return null;
        const [rule] = magic().resolve('节奏音', m[1]);
        if (!rule || rule.preset) return null;
        return { name: rule.name, every: rule.every, first: rule.first, gap: rule.gap, tone: rule.tone, volume: rule.volume, mode: rule.mode };
      },
      extraOf: (line) => {
        const m = GLOBAL('节奏音').exec(String(line).trim());
        return m ? extraFromTokens(splitSpace(m[1]).slice(1).join(' '), blocked, ' ') : '';
      },
    };
  }

  /* ---------- 效果目录里「一直生效」的项：按目录自动生成 ---------- */
  const SKIP = new Set(['target', 'dur', 'frames', 'text', 'src']);
  const TYPE = { color: 'color', text: 'text' };
  let catalogPanels = [];
  function catalogPanel(e) {
    const params = [...(e.macroParams || []), ...(e.params || [])].filter((p) => !SKIP.has(p.key)).map((p) => (p.options && p.options.length
      ? pick(p.key, p.name, str(p.default), p.options.map((o) => [str(o.value), o.label]), p.doc)
      : { key: p.key, name: p.name, type: TYPE[p.type] || 'number', default: str(p.default ?? ''), min: p.min, max: p.max, step: p.step, doc: p.doc || '' }));
    const defaults = () => fromEntries(params);
    const keys = params.map((p) => p.key);
    return {
      id: 'catalog:' + e.id, group: e.group, effectId: e.id, params, extra: true,
      name: e.name, doc: e.doc || '',
      defaults,
      // 指令行的写法只在内核里有一份，生成与解析都交给服务端；自定义附加参数以 key=值 追加在后面。
      lineOf: async (values, extra = '') => {
        const line = (await MW.api.perfRender(e.id, values)).line;
        const custom = cleanExtra(extra, keys, { requireEquals: true });
        return custom ? `${line},${custom}` : line;
      },
      paramsOf: async (line) => {
        const item = (await MW.api.perfParse([String(line)])).items?.[0];
        return item && item.id === e.id ? { ...defaults(), ...(item.params || {}) } : null;
      },
      extraOf: (line) => {
        const raw = String(line || '').trim();
        const idx = raw.indexOf(':');
        return idx < 0 ? '' : extraFromTokens(raw.slice(idx + 1), keys).split(',').filter((tok) => /[=＝]/.test(tok)).join(',');
      },
    };
  }

  const GROUPS = {
    interactive: { name: '互动', icon: 'user', doc: '角色座次与发言切换，按算法一直算到退出为止' },
    sound: { name: '声音', icon: 'audio-lines', doc: '对白录音的整体处理，从下一句起一直生效' },
    lens: { name: '画面滤镜', icon: 'sparkle' },
    mood: { name: '氛围', icon: 'sparkle' },
    camera: { name: '镜头', icon: 'camera' },
    particle: { name: '粒子天气', icon: 'weather' },
  };
  const groupOf = (id) => ({ ...GROUPS[id], id, name: GROUPS[id]?.name || id, icon: GROUPS[id]?.icon || 'sliders-horizontal' });

  const BASE = [seatSetting(), interactive(true, 2), ...Array.from({ length: MAX_SEATS - 1 }, (_, i) => interactive(false, i + 2)), voice(), beat()];
  function list() { return BASE.concat(catalogPanels); }

  MW.SystemPanels = {
    MAX_SEATS, seatsName, GROUPS, groupOf, list,
    get: (id) => list().find((p) => p.id === id) || null,
    setCatalog: (cat) => { catalogPanels = (cat?.effects || []).filter((e) => e.timing === 'persist' && !['video', 'flow'].includes(e.group)).map(catalogPanel); },
    defaultsOf: (panel, values) => panel.defaults(values || {}),
    // 与系统预设值不同的参数；为空就是「系统默认值」。
    changedKeys: (panel, values) => {
      const d = panel.defaults(values || {});
      return panel.params.filter((p) => str(values?.[p.key]) !== str(d[p.key])).map((p) => p.key);
    },
    // 给卡片用的一句话：列出被调整的参数名。
    describe: (panel, values) => {
      const changed = MW.SystemPanels.changedKeys(panel, values);
      return changed.length ? '已调整：' + changed.map((k) => panel.params.find((p) => p.key === k)?.name || k).join('、') : '系统默认值';
    },
    // 从剧本的一行认出它属于哪个面板（中文等显示语言也能认）。
    match: async (line) => {
      const raw = MW.CommandZh ? MW.CommandZh.read(String(line ?? '')) : String(line ?? '');
      const settle = async (read) => { try { return await read(raw); } catch (err) { return null; } };
      for (const panel of list()) {
        if (panel.effectId) continue;
        const values = await settle(panel.paramsOf);
        if (values) return { panel, values, raw, extra: panel.extraOf ? panel.extraOf(raw) : '' };
      }
      // 效果目录里的项：先解析一次拿到目录编号，再只问对应的面板，不为每一项各发一次请求。
      if (!MW.api?.perfParse) return null;
      const item = (await MW.api.perfParse([raw]).catch(() => null))?.items?.[0];
      const panel = item?.id && list().find((p) => p.effectId === item.id);
      if (!panel) return null;
      return { panel, values: { ...panel.defaults(), ...(item.params || {}) }, raw, extra: panel.extraOf ? panel.extraOf(raw) : '' };
    },
  };
})(window.MW);
