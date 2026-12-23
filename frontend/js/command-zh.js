/* 指令的可编辑多语言视图。工程、撤销快照和两个导出器只接收内核语法。
 * 只识别语法所在的位置：不在台词、注释、资源名或自由文本中全局替换。
 * 语言表在 js/domain/command-languages.js；内部键始终是英文规范词。 */
(function (MW) {
  'use strict';
  const L = MW.CommandLanguages || { LANGS: { 'zh-CN': { name: '中文简体指令', short: '中文指令' }, raw: { name: '英语原生指令', short: '指令原文' } }, label: (z) => z, reverse: (z) => z, list: ['zh-CN'] };
  const normalizeLang = (v) => {
    const s = String(v == null ? '' : v).trim();
    if (s === 'raw' || s === 'en') return 'raw';
    if (s === 'zh' || s === 'zh-cn' || s === 'zh_cn' || s === 'cn') return 'zh-CN';
    if (s === 'zh-tw' || s === 'zh_tw' || s === 'tw') return 'zh-TW';
    if (s === 'ja' || s === 'jp' || s === 'japanese') return 'ja';
    if (s === 'ko' || s === 'kr' || s === 'korean') return 'ko';
    return Object.hasOwn(L.LANGS, s) ? s : 'zh-CN';
  };
  let lang = 'zh-CN', lastLang = 'zh-CN', boundButton = null;
  try {
    lang = normalizeLang(localStorage.getItem('mw.commandLanguage') || 'zh-CN');
    lastLang = normalizeLang(localStorage.getItem('mw.commandLanguageLast') || (lang === 'raw' ? 'zh-CN' : lang));
    if (lang !== 'raw') lastLang = lang;
  } catch {}
  const enabled = () => lang !== 'raw';
  // 动态词典：词条仍以中文简中为真值；读/写时按当前显示语言查表并缓存。
  const dictEntries = (entries) => {
    let cachedLang = '', forward = null, reverse = null;
    const build = () => {
      cachedLang = lang; forward = new Map(); reverse = new Map();
      for (const [key, zh] of entries) {
        const shown = L.label ? L.label(zh, lang) : zh;
        forward.set(key, shown);
        if (!reverse.has(shown)) reverse.set(shown, key);
        // 允许直接粘贴中文简中的指令，即使当前选择的是其他显示语言。
        if (!reverse.has(zh)) reverse.set(zh, key);
      }
    };
    return (word, read = false) => { if (cachedLang !== lang) build(); return (read ? reverse : forward).get(word) ?? word; };
  };
  const dict = (obj) => dictEntries(Object.entries(obj));
  const tagName = dict({cine:'光影卷',compose:'演出模板',interactive:'互动',particle:'粒子', fx:'特效', camera:'镜头', act:'立绘动作', transition:'转场', curtain:'幕布',
    title:'标题', video:'视频', at:'定时', perf:'演出段', weather:'天气', prop:'道具', background:'背景', animation:'立绘',
    bubble:'气泡', BGM:'背景音乐', bgm:'背景音乐', set:'设置', table:'角色表', move:'移动', clear:'清空聊天窗',
    hitpoint:'血量', dice:'骰子', wait:'等待'});
  const setting = dict({am_method_default:'默认立绘切换',bb_method_default:'默认气泡切换',bg_method_default:'默认背景切换',
    tx_method_default:'默认文字效果',speech_speed:'语速',asterisk_pause:'句间停顿',inline_method_apply:'行内效果对象',
    method_protocol:'停用默认切换条件',secondary_alpha:'非发言角色透明度',secondary_brightness:'非发言角色亮度',
    am_dur_default:'立绘切换时长',bb_dur_default:'气泡切换时长',bg_dur_default:'背景切换时长',tx_dur_default:'文字效果时长',formula:'动画曲线',
    dialog_mode:'对话模式',interactive_mode:'互动模式',mirror_left:'左侧镜像',mirror_right:'右侧镜像',major_side:'主角侧',
    host_char:'主角角色',interactive_host:'互动主角',weaken_type:'弱化方式',interactive_weaken:'互动弱化',weaken_rate:'弱化速度',
    portrait_in:'入场时长',portrait_out:'退场时长',portrait_dist:'入场距离',interactive_exit_method_default:'默认互动退场',
    seat_system:'同场席位制',same_seat:'同场席位制',interactive_seats:'同场席位制'});
  // 互动模式取值包含内核接受的全部别名；反向统一回译成规范词（普通/turn 等）。
  const modeWords = dictEntries([
    ['normal','普通'],['off','关闭'],['turn','交替'],['host','主角'],
    ['none','普通'],['0','普通'],['false','普通'],['关闭','关闭'],['普通','普通'],
    ['on','交替'],['1','交替'],['true','交替'],['interactive','交替'],['交替','交替'],
    ['protagonist','主角'],['mc','主角'],['主角','主角'],['主持人','主角']
  ]);
  const seatWords = dictEntries([
    ['single','同场单席制'],['double','同场双席制'],
    ['one','同场单席制'],['单席','同场单席制'],['单席制','同场单席制'],['同场单席制','同场单席制'],['old','同场单席制'],['老','同场单席制'],
    ['two','同场双席制'],['双席','同场双席制'],['双席制','同场双席制'],['同场双席制','同场双席制'],['new','同场双席制'],['新','同场双席制']
  ]);
  const settings = new Map([
    ['formula',dict({linear:'线性',quadratic:'二次',quadraticR:'反二次',sigmoid:'正形曲线',right:'右形曲线',left:'左形曲线',sincurve:'正弦'})],
    ['inline_method_apply',dict({both:'全部',animation:'立绘',bubble:'气泡',none:'禁用'})],
    ['method_protocol',dict({identical:'完全一致',charactor:'同一角色',subtype:'同一差分名',none:'禁用'})],
    ['dialog_mode',modeWords],
    ['interactive_mode',modeWords],
    ['major_side',dict({left:'左',right:'右'})],
    ['weaken_type',dict({dim:'变暗',opacity:'半透明',blur:'模糊',exit:'退场',none:'保持'})],
    ['interactive_weaken',dict({dim:'变暗',opacity:'半透明',blur:'模糊',exit:'退场',none:'保持'})],
    ['seat_system',seatWords],['same_seat',seatWords],['interactive_seats',seatWords]
  ]);
  const methodWord = dict({replace:'直接替换',delay:'延迟替换',cross:'交叉溶解',black:'黑场',white:'白场',push:'推入',cover:'覆盖',
    pass:'滑动',leap:'跃入',static:'静止',circular:'环绕',shake:'震动',shake8:'震屏',fade:'淡出',slide:'滑出',slidefade:'滑出淡出',up:'向上',down:'向下',left:'向左',right:'向右',
    major:'大幅',minor:'小幅',entire:'全幅',in:'入场',out:'离场',both:'进出',all:'全部显示',w2w:'逐字',l2l:'逐行',run:'滚动',default:'默认'});
  // 参数化方法：DG45 = 方向 45°，shake10 = 震屏 10；纯数字缩放保持原样。
  const DIR_WORD = '方向', SHAKE_WORD = '震屏';
  function paramMethodWord(w, read) {
    const text = String(w == null ? '' : w);
    if (!text) return text;
    if (!read) {
      let m = /^DG(-?\d+(?:\.\d+)?)$/.exec(text);
      if (m) return (L.label ? L.label(DIR_WORD, lang) : DIR_WORD) + m[1];
      m = /^shake(\d+)$/.exec(text);
      if (m && m[1] !== '8') return (L.label ? L.label(SHAKE_WORD, lang) : SHAKE_WORD) + m[1];
      return text;
    }
    const labels = (zh) => [...new Set([zh, L.label ? L.label(zh, lang) : zh, ...(L.LEX && L.LEX[zh] ? L.LEX[zh] : [])])].filter(Boolean);
    const trimmed = text.trim();
    for (const p of labels(DIR_WORD)) {
      if (!trimmed.startsWith(p)) continue;
      const rest = trimmed.slice(p.length);
      if (/^-?\d+(?:\.\d+)?$/.test(rest)) return 'DG' + rest;
    }
    for (const p of labels(SHAKE_WORD)) {
      if (!trimmed.startsWith(p)) continue;
      const rest = trimmed.slice(p.length);
      if (/^\d+$/.test(rest) && rest !== '8') return 'shake' + rest;
    }
    return text;
  }
  const method = (s, read) => (read?s.replace('＝','='):s).replace(/^[^=＝]+/, name => {
    const words = name.split(/[_·]/), mapped = words.map(w => {
      const p = paramMethodWord(w, read);
      return p !== w ? p : methodWord(w, read);
    });
    return mapped.every((w,i) => w === words[i]) ? name : mapped.join(read ? '_' : '·');
  });
  function methodToken(token, read) {
    const m = token.match(/^[<〈]([^<>〈〉]+)[>〉]$/);
    if (!m) return token;
    const converted = method(m[1], read);
    return `<${converted}>`;
  }
  const flags = dict({true:'真',false:'假',yes:'启用',no:'禁用',on:'开启',off:'关闭',wait:'等待'});
  const common = {at:'开始时间',hold:'持续帧数',track:'轨道',dur:'时长',frames:'帧数',bg:'后台播放'};
  const turnNames={turn:'双人交替',turn2:'双人交替',turn3:'三人交替',turn4:'四人交替',turn5:'五人交替',turn6:'六人交替',turn7:'七人交替',turn8:'八人交替',turn9:'九人交替',turn10:'十人交替'};
  const interactiveCommandKey = dict({...turnNames,host:'主角模式',mirror:'镜像翻转',flip:'翻转',clear:'立绘退场',exit:'退场',off:'退出互动模式',normal:'普通',settings:'设置'});
  const interactiveActionKey = dict({settings:'设置'});
  const interactiveKinds = {...turnNames,host:'主角模式',normal:'普通',interactive:'互动',mirror:'镜像翻转',flip:'翻转',clear:'立绘退场',exit:'退场',off:'退出互动模式',double:'同场双席制',single:'同场单席制'};
  const interactiveKeys = {mode:'模式',host:'主角',major:'主角侧',weaken:'弱化',rate:'弱化速度',dur:'切换时长',back:'后退距离',down:'下沉距离',
    in_dur:'入场时长',out_dur:'退场时长',dist:'滑入距离',exit:'退场效果',mirror_left:'左侧镜像',mirror_right:'右侧镜像',target:'目标',side:'方位',flip:'翻转'};
  const interactiveOptions = new Map([
    ['mode',dictEntries([
      ['normal','普通'],['turn','双人交替'],['host','主角模式'],['off','退出互动模式'],['on','开启'],['interactive','互动'],
      ['none','普通'],['0','普通'],['false','普通'],['关闭','退出互动模式'],['普通','普通'],
      ['1','双人交替'],['true','双人交替'],['交替','双人交替'],['互动','互动'],
      ['protagonist','主角模式'],['mc','主角模式'],['主角','主角模式'],['主持人','主角模式']
    ])],
    ['major',dict({left:'左',right:'右'})],
    ['weaken',dict({dim:'变暗',opacity:'半透明',blur:'模糊',exit:'退场',none:'保持'})],
    ['side',dict({left:'左',right:'右',both:'全部'})],
    ['flip',dict({toggle:'切换',1:'开启',0:'关闭',true:'真',false:'假',yes:'启用',no:'禁用',on:'开启',off:'关闭'})],
    ['exit',dict({default:'全局预设',fade:'淡出',slide:'滑出',slidefade:'滑出淡出',replace:'直接替换'})],
    ['mirror_left',flags],['mirror_right',flags]
  ]);
  // 交替模式没有“主角”，major 显示成“首位站位”；主角模式仍叫“主角侧”。
  const turnKeys = dict({...interactiveKeys, major:'首位站位'});
  const ivAction = dict({on:'开', off:'关'});
  // 互动子命令可以带第二段（只有设置：<interactive:turn:settings> ↔ <互动:双人交替:设置>）。
  const interactiveTarget = (text, read) => {
    const parts = String(text == null ? '' : text).split(read ? /[:：]/ : /:/);
    return parts.map((part, i) => i === 0 ? interactiveCommandKey(part, read) : interactiveActionKey(part, read)).join(':');
  };
  const IV_TURN_NAMES = /^(?:双人|三人|四人|五人|六人|七人|八人|九人|十人)交替$/;
  const kinds = new Map(), defs = new Map(), names = new Map();
  const templateNames=new Map(), templateIds=new Map(), templateFields=new Map();
  const videoFields={key:dict({src:'视频文件',in:'素材入点（秒）',volume:'音量',loop:'循环',rate:'播放速度',key:'超级键',keycolor:'抠像颜色',tolerance:'抠像容差',softness:'抠像柔边',spill:'溢色抑制',edge:'边缘收缩',feather:'边缘羽化'}),options:new Map([['loop',dict({0:'不循环',1:'循环'})],['key',dict({none:'不抠像',green:'绿幕',blue:'蓝幕',custom:'自定义颜色'})]])};
  let rawCatalog = { effects: [] };
  function rebuild() {
    templateNames.clear();templateIds.clear();templateFields.clear();
    const byTag = new Map();
    kinds.clear(); defs.clear(); names.clear();
    for (const effect of [...(rawCatalog.effects||[]),...(MW.Cine?.effects||[])]) {
      const {tag, kind, name, id} = effect;
      if (!byTag.has(tag)) byTag.set(tag, {});
      if (kind) byTag.get(tag)[kind] = name;
      names.set(id, L.label(name, lang));
      const keys = {...common,...(id==='cine.lut'?{lutdata:'自定义色表数据'}:{})}, options = new Map();
      for (const p of [...(effect.macroParams||[]), ...(effect.params||[])]) {
        // 时长有的效果用 frames，有的用 dur；反向查找时不能重名。
        if (p.name === '时长' && p.key !== 'dur') keys.dur = '持续时间';
        keys[p.key] = p.name;
        if (p.options) options.set(p.key, dict(Object.fromEntries(p.options.map(o=>[String(o.value), o.label]))));
      }
      const spec={key:dict(keys),options};defs.set(tag+':'+kind,spec);
      const label=tagName(tag)+'·'+L.label(name, lang);
      templateFields.set(id,spec);templateNames.set(id,label);templateIds.set(label,id);
    }
    // 互动指令没有进入演出目录，单独登记字段与取值。
    kinds.set('interactive', dict(interactiveKinds));
    defs.set('interactive:', {key: dict(interactiveKeys), options: interactiveOptions});
    for (const [tag, table] of byTag) if (!kinds.has(tag)) kinds.set(tag,dict(table));
  }
  function install(catalog) {
    rawCatalog = { effects: (catalog && catalog.effects) || rawCatalog.effects || [] };
    rebuild();
  }
  install({});
  const baseKey = dict(common);
  const trimmed = (s, fn) => s.replace(/^(\s*)(.*?)(\s*)$/s, (_,pre,word,post)=>pre+fn(word)+post);
  // 只有语法逗号分段。视频文件、贴图和自定义名字里的逗号原样保留。
  function fields(s, read, convert) {
    let quote='', start=0, index=0, out='';
    for (let i=0;i<s.length;i++) {
      const c=s[i];
      if (quote) { if (c===quote) quote=''; continue; }
      if ((c==='"'||c==="'") && /(?:^|[=＝])\s*$/.test(s.slice(start,i))) { quote=c; continue; }
      if (c!==',' && c!=='|' && !(read && c==='，')) continue;
      const piece=s.slice(start,i);
      if (c==='，' && /^(?:\s*(?:视频文件|贴图|名称|对象|演出段|src|tex|name|target)\s*[=＝]|[^=＝]*[\\/])/.test(piece) && !/^\s*[^，,=＝]+[=＝]/.test(s.slice(i+1))) continue;
      out+=convert(piece,index++)+(c==='|'?'|':','); start=i+1;
    }
    return out+convert(s.slice(start),index);
  }
  function params(tag, body, read, keys, forcedKind) {
    const kindWord = kinds.get(tag);
    if (!kindWord) return body;
    const first = body.split(/[,，|=＝]/,1)[0].trim();
    const kind = forcedKind || (tag==='title'||tag==='at' ? '' : kindWord(first,true));
    const def = defs.get(tag+':'+(tag==='perf'&&kind==='begin'?'start':kind)) || defs.get(tag+':');
    const keyWord = keys || def?.key || baseKey;
    return fields(body,read,(part,i)=>trimmed(part,token=>{
      const eq=token.search(read?/[=＝]/:/=/);
      if (eq<0) {
        if (!forcedKind && (i===0 && tag!=='title' && tag!=='at' || kind==='stop')) return kindWord(token,read);
        return keyWord(token,read);
      }
      const left=token.slice(0,eq), right=token.slice(eq+1);
      const translateKey = w => keyWord(w, read);
      const key = read ? translateKey(left.trim()) : left.trim();
      const options = def?.options.get(key);
      return trimmed(left,translateKey)+'='+trimmed(right,v=>{
        if (options && options(v,read)!==v) return options(v,read);
        if (['loop','bg','click','mustwatch'].includes(key)) return flags(v,read);
        return v;
      });
    }));
  }
  const music = dict({stop:'停止播放'}), clear = dict({clear:'清除'});
  // 模板只转换预设、参数和枚举。素材键、图层名称、文字与路径始终原样保留。
  function templateJson(raw, read) {
    try {
      const payload = JSON.parse(raw);
      for (const l of payload.图层 || []) {
        const id = read ? (templateIds.get(l.预设) || l.预设) : l.预设;
        const spec = ['视频', '音效'].includes(l.类型) ? videoFields : templateFields.get(id);
        if (!spec) continue;
        if (id) l.预设 = read ? id : templateNames.get(id) || id;
        const map = (p) => Object.fromEntries(Object.entries(p).map(([key, val]) => {
          const k = spec.key(key, read), f = spec.options.get(read ? k : key);
          return [k, typeof val === 'string' && f ? f(val, read) : val];
        }));
        if (l.参数) l.参数 = map(l.参数);
        for (const k of l.关键帧 || []) if (k[7]) k[7] = map(k[7]);
      }
      return JSON.stringify(payload);
    } catch { return raw; }
  }
  function bodyOf(tag, body, read, target) {
    if(tag==='compose')return templateJson(body,read);
    if (tag==='set') {
      if (/_method_default$/.test(target)) return trimmed(body,s=>methodToken(s,read));
      if (settings.has(target)) return trimmed(body,s=>settings.get(target)(s,read));
      if (target==='mirror_left'||target==='mirror_right') return trimmed(body,s=>flags(s,read));
    }
    if (tag==='bubble') return body.replace(/<[^<>]+>/g,t=>methodToken(t,read));
    if (tag==='BGM'||tag==='bgm') return trimmed(body,s=>music(s,read));
    if (tag==='interactive') {
      // 归一化写法 <interactive:子命令>:参数：子命令是交替类的，major 显示成“首位站位”。
      // 新语法：<interactive:turn>:on / :off ↔ <互动:双人交替>:开 / 关；
      // <interactive:turn:settings>:major=left ↔ <互动:双人交替:设置>:首位站位=左；
      // <interactive:settings>:double / single ↔ <互动:设置>:同场双席制 / 同场单席制。
      const sub = target ?? body.split(/[,，|=＝]/,1)[0].trim();
      const base = String(sub).split(/[:：]/)[0];
      const baseLower = base.toLowerCase();
      const turnLike = /^(?:turn\d*|on|interactive)$/i.test(baseLower) || IV_TURN_NAMES.test(base);
      const modeLike = turnLike || /^host$|^主角模式$/.test(baseLower) || /^host$|^主角模式$/.test(base);
      const word = String(body || '').trim();
      const act = ivAction(word, true);
      if (modeLike && (act === 'on' || act === 'off' || /^(?:on|off)$/i.test(word))) {
        const key = act === 'on' || act === 'off' ? act : word.toLowerCase();
        return read ? key : ivAction(key);
      }
      return params(tag, body, read, turnLike ? turnKeys : null);
    }
    return params(tag,body,read);
  }
  // 分段沿用零时长的注释元数据；仅匹配独占一行的标记，正文不参与转换。
  const fragment = /^([ \t]*)[<〈＜《]AVG分段[>〉＞》](?:\s*[:：]\s*(.*?))?\s*$/i;
  // ---- 统一特效动作语法：内部 <fx:动作编号=目标>:time=(时间),参数=(范围),... ----
  const SHOW_TARGETS = { background: '背景', screen: '全屏', all: '全部' };
  function showText(zh, lang) { return L.label ? L.label(zh, lang) : zh; }
  function showAt(s) { return String(s == null ? '' : s).charAt(0) === '=' ? s : ''; }
  function showField(def, rawKey, lang) {
    if (!def) return null;
    const S = MW.ShowSyntax;
    const all = S.fields(def);
    const rev = L.reverse ? L.reverse(rawKey, lang) : rawKey;
    const hit = all.find((f) => f.key === rawKey || f.name === rawKey || showText(f.name, lang) === rawKey || f.name === rev || f.key === rev);
    if (hit) return hit;
    if (S.supportsTarget(def) && (rawKey === 'target' || rawKey === '目标' || rawKey === showText('目标', lang))) return S.fieldByKey(def, 'target');
    return null;
  }
  function showValue(field, raw, lang, read) {
    const val = String(raw == null ? '' : raw).trim();
    if (!field) return val;
    const opts = field.options || [];
    if (!read) {
      if (opts.length) {
        const o = opts.find((x) => String(x.value) === val);
        if (o) return showText(o.label, lang);
      }
      if (field.type === 'enum') return showText(val, lang);
      return val;
    }
    if (opts.length) {
      const rev = L.reverse ? L.reverse(val, lang) : val;
      const o = opts.find((x) => String(x.value) === val || x.label === val || x.label === rev || showText(x.label, lang) === val);
      if (o) return String(o.value);
    }
    if (field.type === 'enum') {
      const rev = L.reverse ? L.reverse(val, lang) : val;
      return rev;
    }
    return val;
  }
  function showTargetOut(t, lang) {
    if (!t) return '';
    if (t === 'background') return showText('背景', lang);
    if (SHOW_TARGETS[t]) return showText(SHOW_TARGETS[t], lang);
    return t;
  }
  function showTargetIn(t, lang) {
    const raw = String(t == null ? '' : t).trim();
    if (!raw) return '';
    if (raw === 'background' || raw === showText('背景', lang) || (L.reverse && L.reverse(raw, lang) === '背景')) return 'background';
    for (const [k, zh] of Object.entries(SHOW_TARGETS)) if (raw === k || raw === zh || raw === showText(zh, lang)) return k;
    return raw;
  }
  function labelIs(zh, raw, lang) {
    const t = String(raw == null ? '' : raw).trim();
    if (!zh) return false;
    if (t === zh || t === showText(zh, lang)) return true;
    const row = L.LEX?.[zh];
    return !!row && row.includes(t);
  }
  function atDisplay(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<([^<>:：]+)>:(.*)$/u.exec(s);
    if (!m) return null;
    const tag = m[1].trim();
    if (!['at', showText('定时', lang), '定时'].includes(tag)) return null;
    const tokens = S.splitTop(m[2] || '', ',，').filter((t) => t.trim() !== '');
    const parts = [];
    for (const tok of tokens) {
      const eq = S.splitEq(tok);
      if (!eq) return null;
      const k = eq[0].trim(), v = eq[1].trim();
      if (S.isTimeKey(k)) {
        const t = S.parseTuple(v);
        if (!t || t.length !== 2) return null;
        const a = Number(t[0]), b = Number(t[1]);
        if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
        parts.push(showText('时间', lang) + '=(' + a + ',' + b + ')');
      } else if (k === 'duration' || labelIs('时长', k, lang) || labelIs('持续帧数', k, lang)) {
        if (v !== '' && !Number.isFinite(Number(v))) return null;
        parts.push(showText('时长', lang) + '=' + v);
      } else if (k === 'track' || labelIs('轨道', k, lang)) {
        if (v !== '' && !Number.isFinite(Number(v))) return null;
        parts.push(showText('轨道', lang) + '=' + v);
      } else return null;
    }
    if (!parts.length) return null;
    return '<' + showText('定时', lang) + '>:' + parts.join(',');
  }
  function atInternal(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<([^<>:：]+)>:(.*)$/u.exec(s);
    if (!m) return null;
    const tag = m[1].trim();
    if (!['at', showText('定时', lang), '定时'].includes(tag)) return null;
    const tokens = S.splitTop(m[2] || '', ',，').filter((t) => t.trim() !== '');
    const parts = [];
    for (const tok of tokens) {
      const eq = S.splitEq(tok);
      if (!eq) return null;
      const k = eq[0].trim(), v = eq[1].trim();
      if (S.isTimeKey(k)) {
        const t = S.parseTuple(v);
        if (!t || t.length !== 2) return null;
        const a = Number(t[0]), b = Number(t[1]);
        if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
        parts.push('time=(' + a + ',' + b + ')');
      } else if (k === 'duration' || labelIs('时长', k, lang) || labelIs('持续帧数', k, lang)) {
        if (v === '' || !Number.isFinite(Number(v))) return null;
        parts.push('duration=' + v);
      } else if (k === 'track' || labelIs('轨道', k, lang)) {
        if (v === '' || !Number.isFinite(Number(v))) return null;
        parts.push('track=' + v);
      } else return null;
    }
    if (!parts.length) return null;
    return '<at>:' + parts.join(',');
  }
  function perfShow(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<perf>:(.*)$/u.exec(s);
    if (!m) return null;
    const tokens = S.splitTop(m[1] || '', ',，');
    const raw = (tokens.shift() || '').trim().toLowerCase();
    const action = (raw === 'start' || raw === 'begin') ? 'start' : raw === 'end' ? 'end' : raw === 'stop' ? 'stop' : '';
    if (!action) return null;
    const label = showText(action === 'start' ? '开始演出' : action === 'end' ? '演出结束' : '停止后台演出', lang);
    const rest = tokens.join(',');
    const localized = rest ? params('perf', rest, false, null, action) : '';
    return `<${showText('演出段', lang)}>:${label}${localized ? ',' + localized : ''}`;
  }
  function perfRead(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<([^<>:：]+)>:(.*)$/u.exec(s);
    if (!m) return null;
    const tag = m[1].trim();
    if (![showText('演出段', lang), '演出段', 'perf'].includes(tag)) return null;
    const tokens = S.splitTop(m[2] || '', ',，');
    const first = (tokens.shift() || '').trim();
    const action = labelIs('开始演出', first, lang) || labelIs('开始', first, lang) || first === 'start' || first === 'begin' ? 'start'
      : labelIs('演出结束', first, lang) || labelIs('结束', first, lang) || first === 'end' ? 'end'
      : labelIs('停止后台演出', first, lang) || labelIs('停止', first, lang) || first === 'stop' ? 'stop' : '';
    if (!action) return null;
    const rest = tokens.join(',');
    const back = rest ? params('perf', rest, true, null, action) : '';
    return `<perf>:${action}${back ? ',' + back : ''}`;
  }
  function composeShow(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<compose>:(.*)$/u.exec(s);
    if (!m) return null;
    let name = null, frames = null, data = null;
    for (const tok of S.splitTop(m[1] || '', ',，')) {
      const eq = S.splitEq(tok);
      if (!eq) return null;
      const k = eq[0].trim(), v = eq[1].trim();
      if (k === 'name') name = S.decodeVal(v);
      else if (k === 'time') {
        const t = S.parseTuple(v);
        if (!t || t.length !== 2) return null;
        const a = Number(t[0]), b = Number(t[1]);
        if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
        frames = Math.round(b - a);
      } else if (k === 'data') data = v;
      else return null;
    }
    if (name == null || frames == null || data == null) return null;
    return `<${showText('演出模板', lang)}>:${showText('名称', lang)}=${S.quoteVal(name)},${showText('时间', lang)}=(0,${frames}),${showText('数据', lang)}=${templateJson(data, false)}`;
  }
  function composeRead(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<([^<>:：]+)>:(.*)$/u.exec(s);
    if (!m) return null;
    const tag = m[1].trim();
    if (![showText('演出模板', lang), '演出模板', 'compose'].includes(tag)) return null;
    const body = (m[2] || '').trim();
    if (!/^(?:名称|名稱|名前|이름|name)\s*[=＝]/u.test(body)) return null;
    let name = null, frames = null, data = null;
    for (const tok of S.splitTop(body, ',，')) {
      const eq = S.splitEq(tok);
      if (!eq) return null;
      const k = eq[0].trim(), v = eq[1].trim();
      if (labelIs('名称', k, lang) || k === 'name') name = S.decodeVal(v);
      else if (k === 'time' || labelIs('时间', k, lang)) {
        const t = S.parseTuple(v);
        if (!t || t.length !== 2) return null;
        const a = Number(t[0]), b = Number(t[1]);
        if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
        frames = Math.round(b - a);
      } else if (labelIs('数据', k, lang) || k === 'data') data = v;
      else return null;
    }
    if (name == null || frames == null || data == null) return null;
    return `<compose>:name=${S.quoteVal(name)},time=(0,${frames}),data=${templateJson(data, true)}`;
  }
  function showFieldName(def, key, lang) {
    const S = MW.ShowSyntax;
    const f = S.fields(def).find((p) => p.key === key);
    return showText(f?.name || key, lang);
  }
  function showInternalLine(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_.-]+)(?:[=＝]([^<>:：]*))?>:(.*)$/u.exec(s);
    if (!m) return null;
    const p = S.parseInternalLine(s);
    if (!p) return null;
    const def = p.def, parsed = S.parseEntries(def, p.body);
    if (parsed.error) return null;
    const parts = [];
    for (const e of parsed.entries) {
      if (e.kind === 'time') {
        parts.push(showText('时间', lang) + '=' + S.formatTuple(e.vals));
      } else if (e.kind === 'value' || e.kind === 'namedTuple') {
        const f = S.fields(def).find((x) => x.key === e.key);
        if (e.scalar) parts.push(showText(f?.name || e.key, lang) + '=' + S.quoteVal(showValue(f, e.vals[0], lang, false)));
        else parts.push(showText(f?.name || e.key, lang) + '=' + S.formatTuple(e.vals));
      } else if (e.kind === 'named') {
        const f = e.field || showField(def, e.key, lang);
        parts.push(showText(f?.name || e.key, lang) + '=' + S.quoteVal(showValue(f, e.value, lang, false)));
      } else if (e.kind === 'bare') {
        const f = e.field;
        if (f) parts.push(showText(f.name || f.key, lang) + '=' + showValue(f, e.value, lang, false));
        else parts.push(e.value);
      } else if (e.kind === 'partial') {
        const key = e.key === 'time' ? showText('时间', lang) : showText(e.field?.name || e.key, lang);
        parts.push(key + '=');
      } else {
        parts.push(e.token || '');
      }
    }
    const action = S.displayName(def, lang);
    const target = showTargetOut(p.target, lang);
    return `<${showText('特效', lang)}:${action}${target ? '=' + target : ''}>:` + parts.join(',');
  }
  function showDisplayLine(s, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const m = /^\s*<([^<>:：]+):([^<>:：=＝]+)(?:[=＝]([^<>:：]*))?>:(.*)$/u.exec(s);
    if (!m) return null;
    const tag = m[1].trim();
    if (![showText('特效', lang), '特效', 'fx'].includes(tag)) return null;
    const rawAction = apiReadAction(m[2].trim(), lang);
    if (!rawAction) return null;
    const def = rawAction;
    const body = (m[4] || '').trim();
    const tokens = S.splitTop(body, ',，').filter((t) => t.trim() !== '');
    const parts = [];
    const used = new Set();
    let timeSeen = false, valueSeen = false;
    const prim = S.primary(def);
    for (const tok of tokens) {
      if (tok.startsWith('(') || tok.startsWith('（')) return null;
      const eq = S.splitEq(tok);
      if (!eq) return null;
      const keyLabel = eq[0].trim(), valRaw = eq[1].trim();
      if (S.isTimeKey(keyLabel)) {
        const tuple = S.parseTuple(valRaw);
        if (!tuple || tuple.length !== 2) return null;
        parts.push('time=' + S.formatTuple(tuple)); timeSeen = true; continue;
      }
      const field = showField(def, keyLabel, lang);
      if (!field) return null;
      if (valRaw.startsWith('(') || valRaw.startsWith('（')) {
        const tuple = S.parseTuple(valRaw);
        if (!tuple || !tuple.length || tuple.length > 2) return null;
        parts.push(field.key + '=' + S.formatTuple(tuple.map((v) => S.decodeVal(v))));
      } else {
        const val = showValue(field, S.decodeVal(valRaw), lang, true);
        parts.push(field.key + '=' + S.quoteVal(val));
      }
      if (field.key === prim?.key) valueSeen = true;
      used.add(field.key);
    }
    const target = m[3] ? showTargetIn(m[3], lang) : '';
    return S.internalLine(def, target, parts.join(','));
  }
  function apiReadAction(token, lang) {
    const S = MW.ShowSyntax;
    if (!S) return null;
    const raw = String(token || '').trim();
    if (S.find(raw)) return S.find(raw);
    const rev = L.reverse ? L.reverse(raw, lang) : raw;
    for (const d of S.effects()) {
      if (raw === d.name || raw === S.displayName(d, lang) || rev === d.name) return d;
    }
    return null;
  }
  function line(s, read) {
    const mark = read ? s.match(fragment) : s.match(/^([ \t]*)#\s*mw-fragment(?:\s+(.*?))?\s*$/i);
    if (mark) return mark[1] + (read ? '# mw-fragment' : '<AVG分段>') + (mark[2] ? (read ? ' ' : ':') + mark[2] : '');
    if (MW.ShowSyntax) {
      const target = read ? lang : (lang === 'raw' ? 'en' : lang);
      if (read) {
        const at = atInternal(s, target);
        if (at != null) return at;
        const pf = perfRead(s, target);
        if (pf != null) return pf;
        const comp = composeRead(s, target);
        if (comp != null) return comp;
        const show = showDisplayLine(s, target);
        if (show != null) return show;
      } else if (lang !== 'raw') {
        const at = atDisplay(s, target);
        if (at != null) return at;
        const pf = perfShow(s, target);
        if (pf != null) return pf;
        const comp = composeShow(s, target);
        if (comp != null) return comp;
        const show = showInternalLine(s, target);
        if (show != null) return show;
      }
    }
    const Sound = MW.SoundSyntax;
    if (Sound) {
      const target = read ? 'zh-CN' : (lang === 'raw' ? 'en' : lang);
      const dir = Sound.translateDirectiveLine(s, target);
      if (dir != null) return dir;
      const inline = Sound.translateInlineTags(s, target);
      if (inline != null) s = inline;
    }
    const m = s.match(/^(\s*)[<〈《＜]([^:：<>〈〉《》＜＞]+)(?:[:：]([^>〉》＞]*))?[>〉》＞]([<〈][^>〉]*[>〉])?[:：]([\s\S]*)$/);
    if (m) {
      const tag=read?tagName(m[2],true):m[2];
      if (tag==='interactive') {
        const hasSub=m[3]!=null;
        const rawSub=hasSub?m[3]:'';
        const target=read?interactiveTarget(rawSub,true):rawSub;
        const shown=read?target:interactiveTarget(rawSub,false);
        const arg=hasSub?':'+shown:'';
        return m[1]+(read?'<interactive'+arg+'>':'<'+tagName('interactive')+arg+'>')+methodToken(m[4]||'',read)+':'+bodyOf('interactive',m[5],read,target);
      }
      if (['fx','camera','particle','curtain','transition','act','title','video','weather','prop','compose','at','perf'].includes(tag)) return s;
      if (tagName(tag)===tag) return s;
      const nameMap=tag==='set' ? setting : null;
      const target=read && nameMap ? nameMap(m[3],true) : m[3];
      const arg=target==null?'':':'+(nameMap && !read ? nameMap(target) : target);
      return m[1]+(read?'<'+tag+arg+'>':'<'+tagName(tag)+arg+'>')+methodToken(m[4]||'',read)+':'+bodyOf(tag,m[5],read,target);
    }
    const d=s.match(/^(\s*\[[^\]]+\])((?:[<〈][^>〉]+[>〉])*)\\?[:：]([\s\S]*)$/);
    if (!d) return s;
    // 只翻译对白的进场方式和句首/句尾文字效果，不碰说话人、正文、声音及富文本。
    const isTextEffect=t=>{
      const m=/^[<〈]([^>〉]+)[>〉]$/.exec(t); if(!m)return false;
      const name=m[1].split(/[=＝]/,1)[0];
      return /^(?:w2w|l2l|all|run)$/.test(name)||/^(?:w2w|l2l|all|run)$/.test(method(name,true));
    };
    const text=d[3].replace(/^[<〈][^>〉]+[>〉]|[<〈][^>〉]+[>〉](?=(?:\{[^{}]*\})*\s*$)/g,t=>
      isTextEffect(t)?methodToken(t,read):t);
    const tags=d[2].replace(/[<〈][^>〉]+[>〉]/g,t=>/^<(音效魔术|节奏音)\s*[=＝]/.test(t)?t:methodToken(t,read));
    return d[1]+tags+':'+text;
  }
  const withLang = (target, fn) => { const prev = lang; lang = target; try { return fn(); } finally { lang = prev; } };
  const chinese = s => withLang('zh-CN', () => line(s, false));
  const show = s => lang === 'raw' ? (MW.SoundSyntax ? MW.SoundSyntax.translateRaw(s) : s) : line(s, false);
  const read = s => withLang(lang === 'raw' ? 'zh-CN' : lang, () => line(s, true));
  const showScript = text => lang === 'raw'
    ? text.split('\n').map(s => MW.SoundSyntax ? MW.SoundSyntax.translateRaw(s) : s).join('\n')
    : text.split('\n').map(s => line(s, false)).join('\n');
  // 只解析改动区；保留未改行的原始字节，包括用户自己的特殊写法。
  const cache = new WeakMap();
  function load(input, raw) {
    const view=showScript(raw);
    if (input.value!==view) input.value=view;
    cache.set(input,{raw,view});
  }
  function source(input) {
    const last=cache.get(input), view=input.value;
    if (last?.view===view) return last.raw;
    const old=last?last.view.split('\n'):[], raw=last?last.raw.split('\n'):[], next=view.split('\n');
    let a=0, b=0;
    while (a<old.length && a<next.length && old[a]===next[a]) a++;
    while (b<old.length-a && b<next.length-a && old.at(-1-b)===next.at(-1-b)) b++;
    const result=[...raw.slice(0,a),...next.slice(a,next.length-b).map(read),...raw.slice(raw.length-b)].join('\n');
    cache.set(input,{view,raw:result}); return result;
  }
  // 用语法分隔符定位同一个光标；切换语言和插入补全时不按字节数猜偏移。
  function locate(before, after, pos) {
    if (before===after || pos===0) return pos;
    if (pos>=before.length) return after.length;
    const sep=/[<〈>〉:：=＝,，|()（）]/g;
    const a=[...before.matchAll(sep)], b=[...after.matchAll(sep)];
    let i=a.findIndex(x=>x.index>=pos);
    if (i<0) i=a.length;
    const start=i?(a[i-1].index+1):0, end=a[i]?.index??before.length;
    const left=i?(b[i-1]?.index??after.length-1)+1:0, right=b[i]?.index??after.length;
    return pos===end?right:Math.min(right,left+pos-start);
  }
  function mapSelection(before, after, state) {
    if (before===after) return state;
    const rows=after.split('\n');
    function offset(pos) {
      if (!pos) return 0;
      const i=before.slice(0,pos).split('\n').length-1, start=before.lastIndexOf('\n',pos-1)+1;
      const old=before.slice(start).split('\n',1)[0];
      return (i?rows.slice(0,i).join('\n').length+1:0)+locate(old,rows[i]||'',pos-start);
    }
    const start=offset(state.start);
    return {...state,start,end:state.start===state.end?start:offset(state.end)};
  }
  function switchInput(input,raw) {
    const before=input.value, state={start:input.selectionStart,end:input.selectionEnd}, dir=input.selectionDirection;
    const y=input.scrollTop, x=input.scrollLeft;
    load(input,raw);
    if(before===input.value)return;
    const {start,end}=mapSelection(before,input.value,state);
    input.setSelectionRange(start,end,dir); input.scrollTop=y; input.scrollLeft=x;
  }
  function paintButton() {
    if (!boundButton) return;
    const info = L.LANGS[lang] || L.LANGS['zh-CN'];
    boundButton.textContent = info.short || info.button || '指令原文';
    boundButton.setAttribute('aria-pressed', String(enabled()));
    const t = L.LANGS[lastLang] || L.LANGS['zh-CN'];
    boundButton.title = lang === 'raw'
      ? `已显示原文。点击切换到${t.name || '中文指令'}`
      : `已显示${info.name || '中文指令'}，可直接编辑。点击查看原始指令`;
  }
  function bind(button) {
    boundButton = button;
    paintButton();
    button.onclick = () => setLanguage(lang === 'raw' ? lastLang : 'raw');
  }
  function setLanguage(code, opts = {}) {
    code = normalizeLang(code);
    if (code !== 'raw') lastLang = code;
    lang = code;
    try {
      localStorage.setItem('mw.commandLanguage', code);
      localStorage.setItem('mw.commandLanguageLast', lastLang);
    } catch {}
    rebuild();
    paintButton();
    if (opts.emit !== false) MW.emit('command-language');
  }
  function languageInfo() {
    const list = ['raw', ...(L.list || ['zh-CN'])];
    return list.map((id) => ({ id, name: (L.LANGS[id] || {}).name || id, selected: id === lang }));
  }
  // 语法高亮按内核规范词着色：任意显示语言都先还原为英文再分类。
  function canonicalToken(token) {
    const s = String(token || '');
    const showHead=/^<([^:：<>]+)[:：]/.exec(s);
    if (showHead && (showHead[1]==='fx' || labelIs('特效', showHead[1], lang) || labelIs('特效', showHead[1], 'zh-CN'))) return '<fx'+s.slice(1+showHead[1].length);
    if (MW.SoundSyntax) {
      const sound = MW.SoundSyntax.translateStandaloneTag(s, 'zh-CN');
      if (sound) return sound;
    }
    const inner = s.slice(1, -1);
    const converted = withLang(lang === 'raw' ? 'zh-CN' : lang, () => line(s + ':x', true));
    if (converted !== s + ':x') {
      const m = /^<([^:：<>]+)(?:[:：]([^>]*))?>/.exec(converted);
      if (m) return '<' + m[1] + (m[2] ? ':' + m[2] : '') + '>';
    }
    const methodConverted = withLang(lang === 'raw' ? 'zh-CN' : lang, () => method(inner, true));
    return '<' + methodConverted + '>';
  }
  MW.CommandZh={install,bind,locate,mapSelection,switchInput,show,read,chinese,showScript,readScript:s=>s.split('\n').map(read).join('\n'),load,source,
    setLanguage, language:()=>lang, languages:languageInfo, canonicalToken,
    get enabled(){return enabled();}, tag:t=>enabled()?tagName(t):t, target:(tag,t)=>enabled()&&tag==='set'?setting(t):t,
    body:(tag,s,target)=>enabled()?bodyOf(tag,s,false,target):s,
    method:s=>enabled()?method(s,false):s,readMethod:s=>withLang('zh-CN',()=>method(s,true)),
    effect:(tag,k,id)=>enabled()?(names.get(id)||kinds.get(tag)?.(k)||k):k,
    help:s=>enabled()?s.replace(/<[a-z]+>:[a-z_0-9,]+/g,show):s};
})(window.MW);
