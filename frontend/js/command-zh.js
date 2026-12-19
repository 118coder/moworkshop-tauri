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
  const dict = (obj) => {
    let cachedLang = '', forward = null, reverse = null;
    const build = () => {
      cachedLang = lang; forward = new Map(); reverse = new Map();
      for (const [key, zh] of Object.entries(obj)) {
        const shown = L.label ? L.label(zh, lang) : zh;
        forward.set(key, shown);
        if (!reverse.has(shown)) reverse.set(shown, key);
        // 允许直接粘贴中文简中的指令，即使当前选择的是其他显示语言。
        if (!reverse.has(zh)) reverse.set(zh, key);
      }
    };
    return (word, read = false) => { if (cachedLang !== lang) build(); return (read ? reverse : forward).get(word) ?? word; };
  };
  const fxTargets = dict({background:'背景'});
  const tagName = dict({cine:'光影卷',compose:'演出模板',interactive:'互动',particle:'粒子', fx:'特效', camera:'镜头', act:'立绘动作', transition:'转场', curtain:'幕布',
    title:'标题', video:'视频', at:'定时', perf:'演出段', weather:'天气', prop:'道具', background:'背景', animation:'立绘',
    bubble:'气泡', BGM:'背景音乐', bgm:'配乐', set:'设置', table:'角色表', move:'移动', clear:'清空聊天窗',
    hitpoint:'血量', dice:'骰子', wait:'等待'});
  const setting = dict({am_method_default:'默认立绘切换',bb_method_default:'默认气泡切换',bg_method_default:'默认背景切换',
    tx_method_default:'默认文字效果',speech_speed:'语速',asterisk_pause:'句间停顿',inline_method_apply:'行内效果对象',
    method_protocol:'停用默认切换条件',secondary_alpha:'非发言角色透明度',secondary_brightness:'非发言角色亮度',
    am_dur_default:'立绘切换时长',bb_dur_default:'气泡切换时长',bg_dur_default:'背景切换时长',tx_dur_default:'文字效果时长',formula:'动画曲线',
    dialog_mode:'对话模式',interactive_mode:'互动模式',mirror_left:'左侧镜像',mirror_right:'右侧镜像',major_side:'主角侧',
    host_char:'主角角色',interactive_host:'互动主角',weaken_type:'弱化方式',interactive_weaken:'互动弱化',weaken_rate:'弱化速度',
    portrait_in:'入场时长',portrait_out:'退场时长',portrait_dist:'入场距离'});
  const settings = new Map([
    ['formula',dict({linear:'线性',quadratic:'二次',quadraticR:'反二次',sigmoid:'正形曲线',right:'右形曲线',left:'左形曲线',sincurve:'正弦'})],
    ['inline_method_apply',dict({both:'全部',animation:'立绘',bubble:'气泡',none:'禁用'})],
    ['method_protocol',dict({identical:'完全一致',charactor:'同一角色',subtype:'同一差分名',none:'禁用'})],
    ['dialog_mode',dict({normal:'普通',turn:'交替',host:'主角',off:'关闭'})],
    ['interactive_mode',dict({normal:'普通',turn:'交替',host:'主角',off:'关闭'})],
    ['major_side',dict({left:'左',right:'右'})],
    ['weaken_type',dict({dim:'变暗',opacity:'半透明',blur:'模糊',exit:'退场',none:'保持'})],
    ['interactive_weaken',dict({dim:'变暗',opacity:'半透明',blur:'模糊',exit:'退场',none:'保持'})]
  ]);
  const methodWord = dict({replace:'直接替换',delay:'延迟替换',cross:'交叉溶解',black:'黑场',white:'白场',push:'推入',cover:'覆盖',
    pass:'滑动',leap:'跃入',static:'静止',circular:'环绕',shake:'震动',shake8:'震屏',up:'向上',down:'向下',left:'向左',right:'向右',
    major:'大幅',minor:'小幅',entire:'全幅',in:'入场',out:'离场',both:'进出',all:'全部显示',w2w:'逐字',l2l:'逐行',run:'滚动',default:'默认'});
  const method = (s, read) => (read?s.replace('＝','='):s).replace(/^[^=＝]+/, name => {
    const words = name.split(/[_·]/), mapped = words.map(w => methodWord(w,read));
    return mapped.every((w,i) => w === words[i]) ? name : mapped.join(read ? '_' : '·');
  });
  function methodToken(token, read) {
    const m = token.match(/^[<〈]([^<>〈〉]+)[>〉]$/);
    if (!m) return token;
    const converted = method(m[1], read);
    return `<${converted}>`;
  }
  const legacy = {rain:'下雨',snow:'下雪',fog:'雾',mist:'薄雾',dust:'浮尘',ember:'余烬',clear:'清除'};
  const oldKinds = {weather:legacy,fx:{...legacy,letterbox:'宽银幕'},camera:{zoom:'变焦',out:'向外',pull:'后拉',wide:'广角',
    pan_x:'水平平移',pan_y:'垂直平移',x:'横坐标',y:'纵坐标',tilt:'倾斜',grade:'色调',clear:'清空镜头'},
    video:{play:'全屏播放'},perf:{begin:'开始演出'}};
  const levels = dict({light:'轻',heavy:'强',max:'最强',none:'无',off:'关闭',clear:'清除'});
  const flags = dict({true:'真',false:'假',yes:'启用',no:'禁用',on:'开启',off:'关闭',wait:'等待'});
  const common = {at:'开始时间',hold:'持续帧数',track:'轨道',dur:'时长',frames:'帧数',bg:'后台播放'};
  const turnNames={turn:'双人交替',turn3:'三人交替',turn4:'四人交替',turn5:'五人交替',turn6:'六人交替',turn7:'七人交替',turn8:'八人交替',turn9:'九人交替',turn10:'十人交替'};
  const interactiveCommandKey = dict({...turnNames,host:'主角模式',mirror:'镜像翻转',clear:'立绘退场',off:'退出互动模式',normal:'退出互动模式',settings:'设置'});
  const interactiveActionKey = dict({settings:'设置'});
  const interactiveKinds = {...turnNames,host:'主角模式',normal:'普通',interactive:'互动',mirror:'镜像翻转',flip:'翻转',clear:'立绘退场',exit:'退场',off:'退出互动模式',double:'同场双席制',single:'同场单席制'};
  const interactiveKeys = {mode:'模式',host:'主角',major:'主角侧',weaken:'弱化',rate:'弱化速度',dur:'切换时长',back:'后退距离',down:'下沉距离',
    in_dur:'入场时长',out_dur:'退场时长',dist:'滑入距离',mirror_left:'左侧镜像',mirror_right:'右侧镜像',target:'目标',side:'方位',flip:'翻转'};
  const interactiveOptions = new Map([
    ['mode',dict({normal:'普通',turn:'双人交替',host:'主角模式',off:'退出互动模式',on:'开启',interactive:'互动'})],
    ['major',dict({left:'左',right:'右'})],
    ['weaken',dict({dim:'变暗',opacity:'半透明',blur:'模糊',exit:'退场',none:'保持'})],
    ['side',dict({left:'左',right:'右',both:'全部'})],
    ['flip',dict({toggle:'切换',1:'开启',0:'关闭',true:'真',false:'假',yes:'启用',no:'禁用',on:'开启',off:'关闭'})],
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
  const videoFields={key:dict({in:'素材入点',volume:'音量',loop:'循环',rate:'播放速度',key:'超级键',keycolor:'抠像颜色',tolerance:'抠像容差',softness:'抠像柔边',spill:'溢色抑制'}),options:new Map([['loop',dict({0:'不循环',1:'循环'})],['key',dict({none:'不抠像',green:'绿幕',blue:'蓝幕',custom:'自定义颜色'})]])};
  let rawCatalog = { effects: [] };
  function rebuild() {
    templateNames.clear();templateIds.clear();templateFields.clear();
    const byTag = new Map(Object.entries(oldKinds).map(([k,v])=>[k,{...v}]));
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
    const legacyForm = !forcedKind && /^[^,，|=＝]*[=＝]/.test(body);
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
      const isOld = legacyForm && ['fx','camera','weather'].includes(tag);
      const translateKey = w => isOld ? kindWord(w,read) : keyWord(w,read);
      const key = read ? translateKey(left.trim()) : left.trim();
      const options = def?.options.get(key) || (key==='grade' && isOld && defs.get('fx:grade')?.options.get('grade'));
      return trimmed(left,translateKey)+'='+trimmed(right,v=>{
        if (options && options(v,read)!==v) return options(v,read);
        if (['loop','bg','click','mustwatch'].includes(key)) return flags(v,read);
        if (isOld && kindWord(key)!==key) return levels(v,read);
        return v;
      });
    }));
  }
  const music = dict({stop:'停止播放'}), clear = dict({clear:'清除'});
  // 模板只转换预设、参数和枚举。素材键、图层名称、文字与路径始终原样保留。
  function templateBody(body,read){
    const m=body.match(/^([^|]+\|\d+\|)(\{.*\})(\s*)$/);if(!m)return body;
    try{
      const payload=JSON.parse(m[2]);
      for(const l of payload.图层){
        const id=read?(templateIds.get(l.预设)||l.预设):l.预设;
        const spec=['视频','音效'].includes(l.类型)?videoFields:templateFields.get(id);
        if(!spec)continue;
        if(id)l.预设=read?id:templateNames.get(id)||id;
        const map=p=>Object.fromEntries(Object.entries(p).map(([key,val])=>{
          const k=spec.key(key,read),f=spec.options.get(read?k:key);
          return [k,typeof val==='string'&&f?f(val,read):val];
        }));
        if(l.参数)l.参数=map(l.参数);
        for(const k of l.关键帧||[])if(k[7])k[7]=map(k[7]);
      }
      return m[1]+JSON.stringify(payload)+m[3];
    }catch{return body;}
  }
  function bodyOf(tag, body, read, target) {
    if(tag==='compose')return templateBody(body,read);
    if(tag==='fx' && target)return params(tag,body,read,null,target);
    if (tag==='title') return body.split('|').map((s,i)=>i?params(tag,s,read):s).join('|');
    if (tag==='set') {
      if (/_method_default$/.test(target)) return trimmed(body,s=>methodToken(s,read));
      if (settings.has(target)) return trimmed(body,s=>settings.get(target)(s,read));
      if (target==='mirror_left'||target==='mirror_right') return trimmed(body,s=>flags(s,read));
    }
    if (tag==='BGM'||tag==='bgm') return trimmed(body,s=>music(s,read));
    if (tag==='prop') return trimmed(body,s=>clear(s,read));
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
  function line(s, read) {
    const mark = read ? s.match(fragment) : s.match(/^([ \t]*)#\s*mw-fragment(?:\s+(.*?))?\s*$/i);
    if (mark) return mark[1] + (read ? '# mw-fragment' : '<AVG分段>') + (mark[2] ? (read ? ' ' : ':') + mark[2] : '');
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
      if (tag==='fx' && m[3] != null && m[3].trim() !== '') {
        const kw=kinds.get('fx');
        const sub=m[3].trim();
        const parts=sub.split(read?/[=＝]/:/([=＝])/);
        const rawParts=sub.split(/[=＝]/,2);
        const kindInput=rawParts[0].trim(),targetInput=(rawParts[1]||'').trim();
        const kindRaw=read?(kw?kw(kindInput,true):kindInput):kindInput;
        const kindShown=kw?kw(kindInput,false):kindInput;
        if(read){
          const target=targetInput?fxTargets(targetInput,true):'';
          const head='<fx:'+kindRaw+(target?'='+target:'')+'>';
          return m[1]+head+methodToken(m[4]||'',read)+':'+bodyOf('fx',m[5],read,kindRaw);
        }
        const target=targetInput?fxTargets(targetInput,false):'';
        const head='<'+tagName('fx')+':'+kindShown+(target?'='+target:'')+'>';
        return m[1]+head+methodToken(m[4]||'',read)+':'+bodyOf('fx',m[5],read,kindRaw);
      }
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
  const show = s => lang === 'raw' ? s : line(s, false);
  const read = s => withLang(lang === 'raw' ? 'zh-CN' : lang, () => line(s, true));
  const showScript = text => lang === 'raw' ? text : text.split('\n').map(s => line(s, false)).join('\n');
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
    const sep=/[<〈>〉:：=＝,，|]/g;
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
    if (!/^[<〈].*[>〉]$/.test(s)) return s;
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
