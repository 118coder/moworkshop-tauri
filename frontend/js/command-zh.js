/* 指令的可编辑中文视图。工程、撤销快照和两个导出器只接收内核语法。
 * 只识别语法所在的位置：不在台词、注释、资源名或自由文本中全局替换。 */
(function (MW) {
  'use strict';
  const dict = obj => {
    const forward = new Map(Object.entries(obj)), reverse = new Map();
    for (const [key, label] of forward) reverse.set(label, key);
    return (word, read = false) => (read ? reverse : forward).get(word) ?? word;
  };
  const tagName = dict({cine:'光影卷',compose:'演出模板',interactive:'互动',particle:'粒子', fx:'特效', camera:'镜头', act:'立绘动作', transition:'转场', curtain:'幕布',
    title:'标题', video:'视频', at:'定时', perf:'演出段', weather:'天气', prop:'道具', background:'背景', animation:'立绘',
    bubble:'气泡', BGM:'背景音乐', bgm:'配乐', set:'设置', table:'角色表', move:'移动', clear:'清空聊天窗',
    hitpoint:'血量', dice:'骰子', wait:'等待'});
  const setting = dict({am_method_default:'默认立绘切换',bb_method_default:'默认气泡切换',bg_method_default:'默认背景切换',
    tx_method_default:'默认文字效果',speech_speed:'语速',asterisk_pause:'句间停顿',inline_method_apply:'行内效果对象',
    method_protocol:'停用默认切换条件',secondary_alpha:'非发言角色透明度',secondary_brightness:'非发言角色亮度',
    am_dur_default:'立绘切换时长',bb_dur_default:'气泡切换时长',bg_dur_default:'背景切换时长',tx_dur_default:'文字效果时长',formula:'动画曲线',
    dialog_mode:'对话模式',mirror_left:'左侧镜像',mirror_right:'右侧镜像',major_side:'主角侧',host_char:'主角角色'});
  const settings = new Map([
    ['formula',dict({linear:'线性',quadratic:'二次',quadraticR:'反二次',sigmoid:'正形曲线',right:'右形曲线',left:'左形曲线',sincurve:'正弦'})],
    ['inline_method_apply',dict({both:'全部',animation:'立绘',bubble:'气泡',none:'禁用'})],
    ['method_protocol',dict({identical:'完全一致',charactor:'同一角色',subtype:'同一差分名',none:'禁用'})]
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
    if (converted === m[1]) return token;
    return read ? `<${converted}>` : `〈${converted}〉`;
  }
  const legacy = {rain:'下雨',snow:'下雪',fog:'雾',mist:'薄雾',dust:'浮尘',ember:'余烬',clear:'清除'};
  const oldKinds = {weather:legacy,fx:{...legacy,letterbox:'宽银幕'},camera:{zoom:'变焦',out:'向外',pull:'后拉',wide:'广角',
    pan_x:'水平平移',pan_y:'垂直平移',x:'横坐标',y:'纵坐标',tilt:'倾斜',grade:'色调',clear:'清空镜头'},
    video:{play:'全屏播放'},perf:{begin:'开始演出'}};
  const levels = dict({light:'轻',heavy:'强',max:'最强',none:'无',off:'关闭',clear:'清除'});
  const flags = dict({true:'真',false:'假',yes:'启用',no:'禁用',on:'开启',off:'关闭',wait:'等待'});
  const common = {at:'开始时间',hold:'持续帧数',track:'轨道',dur:'时长',frames:'帧数',bg:'后台播放'};
  const kinds = new Map(), defs = new Map(), names = new Map();
  let enabled = true;
  try { enabled = localStorage.getItem('mw.commandLanguage') !== 'raw'; } catch {}
  const templateNames=new Map(), templateIds=new Map(), templateFields=new Map();
  const videoFields={key:dict({in:'素材入点',volume:'音量',loop:'循环',rate:'播放速度'}),options:new Map([['loop',dict({0:'不循环',1:'循环'})]])};
  function install(catalog) {
    templateNames.clear();templateIds.clear();templateFields.clear();
    const byTag = new Map(Object.entries(oldKinds).map(([k,v])=>[k,{...v}]));
    kinds.clear(); defs.clear(); names.clear();
    for (const effect of [...(catalog.effects||[]),...(MW.Cine?.effects||[])]) {
      const {tag, kind, name, id} = effect;
      if (!byTag.has(tag)) byTag.set(tag, {});
      if (kind) byTag.get(tag)[kind] = name;
      names.set(id,name);
      const keys = {...common,...(id==='cine.lut'?{lutdata:'自定义色表数据'}:{})}, options = new Map();
      for (const p of [...effect.macroParams, ...effect.params]) {
        // 时长有的效果用 frames，有的用 dur；反向查找时不能重名。
        if (p.name === '时长' && p.key !== 'dur') keys.dur = '持续时间';
        keys[p.key] = p.name;
        if (p.options) options.set(p.key, dict(Object.fromEntries(p.options.map(o=>[String(o.value), o.label]))));
      }
      const spec={key:dict(keys),options};defs.set(tag+':'+kind,spec);
      const label=tagName(tag)+'·'+name;
      templateFields.set(id,spec);templateNames.set(id,label);templateIds.set(label,id);
    }
    for (const [tag, table] of byTag) kinds.set(tag,dict(table));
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
      out+=convert(piece,index++)+(c==='|'?'|':read?',':'，'); start=i+1;
    }
    return out+convert(s.slice(start),index);
  }
  function params(tag, body, read) {
    const kindWord = kinds.get(tag);
    if (!kindWord) return body;
    const first = body.split(/[,，|=＝]/,1)[0].trim();
    const legacyForm = /^[^,，|=＝]*[=＝]/.test(body);
    const kind = tag==='title'||tag==='at' ? '' : kindWord(first,true);
    const def = defs.get(tag+':'+(tag==='perf'&&kind==='begin'?'start':kind)) || defs.get(tag+':');
    const keyWord = def?.key || baseKey;
    return fields(body,read,(part,i)=>trimmed(part,token=>{
      const eq=token.search(read?/[=＝]/:/=/);
      if (eq<0) {
        if (i===0 && tag!=='title' && tag!=='at' || kind==='stop') return kindWord(token,read);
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
    if (tag==='title') return body.split('|').map((s,i)=>i?params(tag,s,read):s).join('|');
    if (tag==='set') {
      if (/_method_default$/.test(target)) return trimmed(body,s=>methodToken(s,read));
      if (settings.has(target)) return trimmed(body,s=>settings.get(target)(s,read));
    }
    if (tag==='BGM'||tag==='bgm') return trimmed(body,s=>music(s,read));
    if (tag==='prop') return trimmed(body,s=>clear(s,read));
    return params(tag,body,read);
  }
  function line(s, read) {
    const m = s.match(/^(\s*)[<〈《＜]([^:：<>〈〉《》＜＞]+)(?:[:：]([^>〉》＞]*))?[>〉》＞]([<〈][^>〉]*[>〉])?[:：]([\s\S]*)$/);
    if (m) {
      const tag=read?tagName(m[2],true):m[2];
      if (tagName(tag)===tag) return s;
      const target=tag==='set' && read ? setting(m[3],true) : m[3];
      const colon=read?':':'：';
      const arg=target==null?'':colon+(tag==='set'&&!read?setting(target):target);
      return m[1]+(read?'<'+tag+arg+'>':'〈'+tagName(tag)+arg+'〉')+methodToken(m[4]||'',read)+colon+bodyOf(tag,m[5],read,target);
    }
    const d=s.match(/^(\s*\[[^\]]+\])([<〈][^>〉]+[>〉])?:([\s\S]*)$/);
    if (!d) return s;
    // 只翻译对白的进场方式和句首/句尾文字效果，不碰说话人、正文、声音及富文本。
    const text=d[3].replace(/^[<〈][^>〉]+[>〉]|[<〈][^>〉]+[>〉](?=(?:\{[^{}]*\})*\s*$)/g,t=>
      /^[<〈](?:w2w|l2l|all|run|逐字|逐行|全部显示|滚动)(?:[=＝]\d*)?[>〉]$/.test(t)?methodToken(t,read):t);
    return d[1]+methodToken(d[2]||'',read)+':'+text;
  }
  const chinese = s=>line(s,false), show = s=>enabled?chinese(s):s, read = s=>line(s,true);
  const showScript = text=>enabled?text.split('\n').map(chinese).join('\n'):text;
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
  function switchInput(input,raw) {
    const before=input.value, a=input.selectionStart, b=input.selectionEnd, y=input.scrollTop, x=input.scrollLeft;
    load(input,raw);
    const rows=input.value.split('\n');
    function offset(pos) {
      const i=before.slice(0,pos).split('\n').length-1, start=before.lastIndexOf('\n',pos-1)+1;
      const old=before.slice(start).split('\n',1)[0];
      return (i?rows.slice(0,i).join('\n').length+1:0)+locate(old,rows[i]||'',pos-start);
    }
    input.setSelectionRange(offset(a),offset(b)); input.scrollTop=y; input.scrollLeft=x;
  }
  function bind(button) {
    function paint() {
      button.textContent=enabled?'中文指令':'指令原文';
      button.setAttribute('aria-pressed',String(enabled));
      button.title=enabled?'已显示中文，可直接编辑。点击查看原始指令':'已显示原文。点击切换到中文指令';
    }
    paint();
    button.onclick=()=>{
      enabled=!enabled; paint();
      try { localStorage.setItem('mw.commandLanguage',enabled?'zh':'raw'); } catch {}
      MW.emit('command-language');
    };
  }
  MW.CommandZh={install,bind,locate,switchInput,show,read,chinese,showScript,readScript:s=>s.split('\n').map(read).join('\n'),load,source,
    get enabled(){return enabled;}, tag:t=>enabled?tagName(t):t, target:(tag,t)=>enabled&&tag==='set'?setting(t):t,
    body:(tag,s,target)=>enabled?bodyOf(tag,s,false,target):s,
    method:s=>enabled?method(s,false):s,readMethod:s=>method(s,true),
    effect:(tag,k,id)=>enabled?(names.get(id)||kinds.get(tag)?.(k)||k):k,
    help:s=>enabled?s.replace(/<[a-z]+>:[a-z_0-9,]+/g,chinese):s};
})(window.MW);
