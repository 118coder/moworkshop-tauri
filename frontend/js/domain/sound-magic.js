/* 音效魔术的共同执行层。RGL 注释保持零帧，句序只认内核编出的对白。
 * 预览、面板和出片都以句首为 PCM 零点。拆片、跳播与倍速不重掷随机数。 */
((MW)=>{
  'use strict';
  const rate=48000, tau=2*Math.PI;
  const normLine=raw=>MW.SoundSyntax?MW.SoundSyntax.toChineseLine(raw):raw;
  const normScript=text=>MW.SoundSyntax?MW.SoundSyntax.toChineseScript(text):text;
  const presets={
    原声:[0,0,0,'不改变声音'],机器人:[90,0,8,'金属环调'],牛头人:[92,-7,12,'低沉厚声'],空灵呼唤:[82,3,60,'高音与回声'],
    五音不全:[95,0,6,'逐拍跑调'],小精灵:[94,7,10,'轻快高音'],旧电台:[94,0,0,'窄频颗粒'],深海:[90,-4,35,'缓慢起伏'],
    双生:[62,1,15,'双声叠唱'],星际通讯:[90,2,19,'断续电波'],山谷:[85,0,72,'层层回响'],颤音:[94,0,4,'快速起伏']
  };
  const beats=['关闭','森林语','泡泡语','低声咕哝','哒哒哒','木鱼','机械键盘','像素跳音','风铃','电报码','水滴'];
  const bound=(n,lo,hi,fallback)=>Number.isFinite(+n)&&n!==''?Math.min(hi,Math.max(lo,Math.round(+n))):fallback;
  const isAssetKey=name=>/^音效\/.+/.test(name);
  const audioLibrary=()=>Array.isArray(MW.S?.summary?.mediaByType?.Audio)?MW.S.summary.mediaByType.Audio:[];
  // 节奏音可以直接引用音效库里的 Audio 素材名，也兼容旧的「音效/素材名」写法。
  function beatAssetName(name){
    const key=String(name??'');
    if(isAssetKey(key))return key.slice(3);
    return !beats.includes(key)&&audioLibrary().includes(key)?key:'';
  }
  function beatNames(){
    return [...new Set([...beats.filter(n=>n!=='关闭'),...audioLibrary()])];
  }
  const validBeatName=name=>beats.includes(name)||isAssetKey(name)||audioLibrary().includes(name);
  function parse(raw){
    raw=normLine(raw);
    const match=/^\s*#\s*(音效魔术|节奏音)\s*[:：]\s*(随机打字音\s*[（(][^）)]*[）)]|"(?:[^"\\]|\\.)*"|[^\s,，"]+)(.*)$/u.exec(raw);
    if(!match)return null;
    const [,kind,token,tail]=match, opts=Object.create(null);
    let key=token;
    if(token.startsWith('"')){try{key=JSON.parse(token);}catch{return null;}}
    if(/[\r\n]/.test(key))return null;
    for(const [,k,v] of tail.matchAll(/([\p{L}]+)\s*[=＝]\s*([^\s,，]+)/gu))opts[k]=v;
    const count=bound(opts.句数,0,99999,0);
    if(kind==='音效魔术'){
      const name=key==='关闭'?'原声':key==='机械人'?'机器人':key;
      if(!Object.hasOwn(presets,name))return null;
      const [mix,pitch,echo]=presets[name];
      return {kind,name,count,mix:bound(opts.强度,0,100,mix),pitch:bound(opts.音高,-12,12,pitch),echo:bound(opts.回声,0,90,echo)};
    }
    let pool=null;
    const poolMatch=/^随机打字音\s*[（(]([^）)]*)[）)]$/u.exec(key.trim());
    if(poolMatch){
      const names=poolMatch[1].split(/[,，]/).map((part)=>{
        let t=part.trim();
        if(t.startsWith('"')){try{t=JSON.parse(t);}catch{return '';}}
        return t;
      }).filter(Boolean);
      if(names.length<1||names.length>5||names.some(n=>n==='关闭'||!validBeatName(n)))return null;
      pool=names;key=poolText(names);
    }else if(!validBeatName(key))return null;
    const opt=(...names)=>{for(const n of names)if(opts[n]!=null)return opts[n];return undefined;};
    const every=bound(opt('每几轮播放一次节奏音','每','every'),1,999,1);
    return {kind,name:key,pool,count,every,first:bound(opt('从第几句开始','首','first'),1,every,every),gap:bound(opt('间距','gap'),45,380,102),
      volume:bound(opt('音量','volume'),0,100,62),tone:bound(opt('音高','tone'),-12,12,0),mode:['替换','叠加','空白'].includes(opt('模式','mode'))?opt('模式','mode'):'空白'};
  }
  // 预设里也能引用带空格、引号或尖括号的素材，不能让文件名提前结束标签。
  const quote=name=>/[\s,，"\\<>]/.test(name)?JSON.stringify(name).replaceAll('<','\\u003c').replaceAll('>','\\u003e'):name;
  const poolText=names=>'随机打字音('+names.map(quote).join(',')+')';
  function format(rule){
    const {name,kind,count}=rule;
    const token=kind==='节奏音'?(rule.pool?.length?poolText(rule.pool):quote(name)):quote(name);
    const params=kind==='音效魔术'?name==='原声'?'':` 强度=${rule.mix} 音高=${rule.pitch} 回声=${rule.echo}`:
      name==='关闭'?'':` 每几轮播放一次节奏音=${rule.every} 从第几句开始=${rule.first} 间距=${rule.gap} 音高=${rule.tone} 音量=${rule.volume} 模式=${rule.mode}`;
    return `# ${kind}:${token}${params}${count?` 句数=${count}`:''}`;
  }
  // 只拆角色名和冒号之间的标签。正文中提到同名指令也不能触发声音。
  const header=/^(\s*\[[^\]]+\])((?:<[^<>]+>)*)(\\?[:：])/u;
  const audioTag=/^<(音效魔术|节奏音)\s*[=＝]\s*([^<>]+)>$/u;
  const globalTag=/^\s*<全局\s*[:：]\s*(音效魔术|节奏音)\s*[=＝]\s*([^<>]+)>\s*$/u;
  const defTag=/^\s*<音效预设\s*[:：]\s*([^=＝<>]+?)\s*[=＝]\s*([^<>]+)>\s*$/u;
  const combos=new Map([['林间精灵','小精灵 节奏音=森林语 模式=替换'],['深海来电','深海 节奏音=泡泡语 模式=替换'],['像素电波','星际通讯 节奏音=像素跳音 模式=替换']]);
  function split(raw){
    raw=normLine(raw);
    const m=header.exec(raw);if(!m)return null;
    const audio=[],visual=[];
    for(const tag of m[2].match(/<[^<>]+>/g)||[]){
      const a=audioTag.exec(tag);if(a)audio.push({kind:a[1],value:a[2],tag});else visual.push(tag);
    }
    const suffix=raw.slice(m[0].length),method=visual.join('');
    return {head:m[1],prefix:m[0],colon:m[3],audio,method,suffix,clean:m[1]+method+':'+suffix};
  }
  function visual(raw){
    const sound=MW.SoundSyntax?MW.SoundSyntax.mightHaveSound(raw):(raw.includes('音效魔术')||raw.includes('节奏音')||raw.includes('音效预设'));
    if(!sound&&!raw.includes('：')&&!raw.includes('\:'))return raw;
    const norm=normLine(raw);
    if(globalTag.test(norm)||defTag.test(norm))return '# '+raw.trim();
    return split(raw)?.clean??raw;
  }
  const validName=name=>/^[\p{L}\p{N}_-]{1,24}$/u.test(name)&&!Object.hasOwn(presets,name)&&!combos.has(name)&&!['机械人',...beats,...audioLibrary()].includes(name);
  function bundle(value){
    const [voice,rhythm]=value.split(/\s+节奏音\s*[=＝]\s*/u);
    const fx=parse('# 音效魔术:'+voice),beat=rhythm?parse('# 节奏音:'+rhythm):null;
    return fx&&(!rhythm||beat)?[fx,beat].filter(Boolean):null;
  }
  function definitions(text,warn){
    text=normScript(text);
    const defs=new Map();let line=0;
    for(const row of text.split('\n')){
      line++;
      const m=defTag.exec(row);if(!m)continue;
      if(!validName(m[1])){warn?.(line,'预设名无效或与内置名称重复。');continue;}
      const pair=bundle(m[2]);
      if(!pair){warn?.(line,`“${m[1]}”中的变声或节奏音无法识别。`);continue;}
      if(defs.has(m[1]))warn?.(line,`“${m[1]}”已定义过，本集将使用最后一次定义。`);
      defs.set(m[1],pair);
    }
    return defs;
  }
  function resolve(kind,value,defs){
    const key=((MW.SoundSyntax?.tokenize?.(value))||value.trim().split(/\s+/))[0];
    const preset=kind==='音效魔术'&&(defs?.get(key)||combos.has(key)&&bundle(combos.get(key)));
    if(preset){
      const count=bound(/\s句数[=＝](\d+)/.exec(value)?.[1],0,99999,0);
      return preset.map(r=>({...r,count,preset:key}));
    }
    const r=parse(`# ${kind}:${value}`);return r?[r]:[];
  }
  function directives(raw,defs){
    raw=normLine(raw);
    const g=globalTag.exec(raw);if(g)return resolve(g[1],g[2],defs);
    const old=parse(raw);return old?[old]:[];
  }
  function short(r){
    const base=r.kind==='音效魔术'?parse(`# 音效魔术:${quote(r.name)}`):r.pool?.length?parse('# 节奏音:哒哒哒'):parse(`# 节奏音:${quote(r.name)}`);
    const fields=r.kind==='音效魔术'?{mix:'强度',pitch:'音高',echo:'回声'}:{every:'每几轮播放一次节奏音',first:'从第几句开始',gap:'间距',tone:'音高',volume:'音量',mode:'模式'};
    let value=r.name==='原声'?'关闭':r.pool?.length?poolText(r.pool):quote(r.name);
    if(base&&!['原声','关闭'].includes(r.name))for(const [key,label] of Object.entries(fields)){
      if(r[key]!== (key==='first'?r.every:base[key]))value+=` ${label}=${r[key]}`;
    }
    return value;
  }
  function definition(name,fx,beat){
    return `<音效预设:${name}=${short(fx)}${beat?' 节奏音='+short(beat):''}>`;
  }
  function writeInline(raw,edits,defs){
    const d=split(raw);if(!d)return raw;
    const changed=new Set(edits.map(e=>e.kind));
    const keep=d.audio.flatMap(a=>{
      const rules=resolve(a.kind,a.value,defs);
      if(!rules.length)return changed.has(a.kind)?[]:[a.tag];
      if(!rules.some(r=>changed.has(r.kind)))return [a.tag];
      return rules.filter(r=>!changed.has(r.kind)).map(r=>`<${r.kind}=${short(r)}>`);
    });
    return d.head+edits.filter(r=>!r.omit).map(r=>`<${r.kind}=${r.value}>`).join('')+keep.join('')+d.method+d.colon+d.suffix;
  }
  // 旧桌面服务只接收等行的画面副本。仅临时快照带可校验的原行头，工程和导出的原稿不改写。
  const marker='\n[mw.audio-headers.v1] ';
  function compatible(doc,snapshot=false){
    if(!doc?.rgl||MW.S.server?.soundHeaders)return doc;
    const sound=MW.SoundSyntax?MW.SoundSyntax.mightHaveSound(doc.rgl):/<(?:音效魔术|节奏音|全局|音效预设)/.test(doc.rgl);
    if(!sound&&!/[\]>](?:\:|：)/.test(doc.rgl))return doc;
    const heads=[];
    const rows=doc.rgl.split('\n').map((row,i)=>{
      const clean=visual(row);
      if(clean!==row&&snapshot)heads.push([i,split(row)?.prefix||row]);
      return clean;
    });
    const rgl=rows.join('\n');if(doc.rgl===rgl)return doc;
    const wire={...doc,rgl};
    if(snapshot)wire.meta={...doc.meta,describe:(doc.meta?.describe||'')+marker+JSON.stringify(heads)};
    return wire;
  }
  function restore(doc){
    const desc=doc?.meta?.describe||'',pos=desc.lastIndexOf(marker);if(pos<0)return doc;
    try{
      const heads=JSON.parse(desc.slice(pos+marker.length)),rows=doc.rgl.split('\n');
      if(!Array.isArray(heads)||!heads.length||heads.length>rows.length)return doc;
      for(const [i,prefix] of heads){
        if(!Number.isInteger(i)||typeof prefix!=='string'||/[\n\r]/.test(prefix)||rows[i]==null)return doc;
        const raw=prefix+(split(rows[i])?.suffix||'');if(raw===rows[i]||visual(raw)!==rows[i])return doc;
        rows[i]=raw;
      }
      return {...doc,rgl:rows.join('\n'),meta:{...doc.meta,describe:desc.slice(0,pos)}};
    }catch{return doc;}
  }
  // 短范围覆盖到期后，外层指令按原句序接续，不会把第 3、6、9 句挪位。
  function plan(text,tl,warnings){
    text=normScript(text);
    const rules=new Map();
    if(!/音效魔术|节奏音|音效预设/.test(text))return rules;
    const warn=(line,message)=>warnings?.push({line,code:'W_SOUND_MAGIC',message});
    const defs=definitions(text,warn),spoken=new Set(tl.segments.filter(s=>s.dialogue&&s.frames>0).map(s=>s.line));
    const layers={音效魔术:[],节奏音:[]};let index=0,line=0;
    for(const raw of text.split('\n')){
      line++;
      // 在读下一条指令前结束已到期的覆盖，避免误关先前独立设置的节奏。
      for(const stack of Object.values(layers))while(stack.length&&stack.at(-1).count&&index-stack.at(-1).at>=stack.at(-1).count)stack.pop();
      if(!spoken.has(line)){
        const list=directives(raw,defs);
        if(!list.length&&globalTag.test(raw))warn(line,'全局声音指令未生效，请检查预设名或节奏音名称。');
        // 变声自带的节奏随组合结束。用户另写的独立节奏继续按原来的相位播放。
        if(list.length===1&&list[0].kind==='音效魔术'&&layers.节奏音.at(-1)?.preset){
          list.push({...parse('# 节奏音:关闭'),count:list[0].count});
        }
        for(const r of list){
          const stack=layers[r.kind];if(!r.count)stack.length=0;
          stack.push({...r,at:index,line});
        }
        continue;
      }
      let fx=layers.音效魔术.at(-1),beat=layers.节奏音.at(-1);
      for(const tag of split(raw)?.audio||[]){
        const items=resolve(tag.kind,tag.value,defs);
        if(!items.length)warn(line,`未识别${tag.kind}“${tag.value.slice(0,36)}”，本句忽略此标签。`);
        for(const r of items){
          const one={...r,at:index,line,count:1};
          if(r.kind==='音效魔术'){
            fx=one;
            if(r.name==='原声'&&beat?.preset)beat=undefined;
          }else beat=one;
        }
      }
      if(fx||beat)rules.set(line,{fx,beat,ordinal:beat?index-beat.at+1:0});
      index++;
    }
    return rules;
  }
  let cachedText,cachedPlan,cachedTimeline,cachedWarnings;
  function rules(){
    const text=MW.S.doc?.rgl||'',tl=MW.S.tl;
    if(cachedTimeline!==tl||cachedText!==text){
      cachedWarnings=[];cachedPlan=plan(text,tl||{segments:[]},cachedWarnings);cachedText=text;cachedTimeline=tl;
    }
    return cachedPlan;
  }
  const hit=(beat,n)=>n>=beat.first&&(n-beat.first)%beat.every===0;
  const pickPool=(pool,seed)=>{
    let h=2166136261;
    for(const ch of String(seed)){h^=ch.codePointAt(0);h=Math.imul(h,16777619);}
    // FNV 之后再做雪崩混合，避免连续句号只取低位时总落到同一个音效。
    h^=h>>>16;h=Math.imul(h,0x7feb352d);h^=h>>>15;h=Math.imul(h,0x846ca68b);h^=h>>>16;
    return pool[(h>>>0)%pool.length];
  };
  function arrange(seg,original,rule=rules().get(seg.line)){
    if(!rule||!seg.dialogue)return original;
    const {beat,ordinal}=rule,fx=rule.fx?.name!=='原声'&&rule.fx?.mix?rule.fx:null;
    const hasVoice=original.some(c=>c.voice),use=beat&&beat.name!=='关闭'&&(beat.mode!=='空白'||!hasVoice);
    const replace=use&&beat.mode==='替换';
    const tracks=original.filter(c=>!replace||!c.voice).map(c=>c.voice&&fx?{...c,magic:{fx}}:c);
    if(use){
      // 间隔中的静句也要阻止自动朗读补位，保留环境音和普通 SE。
      tracks.noSpeech=true;
      if(hit(beat,ordinal)&&beat.volume){
        const chosen=beat.pool?.length?pickPool(beat.pool,`${seg.line}:${ordinal}:${beat.first}:${beat.every}`):beat.name;
        const assetName=beatAssetName(chosen),asset=!!assetName,name=asset?assetName:chosen;
        const text=MW.plain(MW.dialogueText(seg.dialogue).text);
        const binding=asset&&MW.S.summary?.mediaAssets?.[name];
        const builtin=/^sfx:(door|paper|thunder)$/.test(binding)?binding:null;
        const magicBeat=chosen===beat.name?beat:{...beat,name:chosen};
        const magic={beat:magicBeat,fx,asset,text,builtin};
        tracks.push({name,voice:true,kind:'beat',delay:0,magic});
      }
    }
    return tracks;
  }
  // 字符、标点和音节位置决定音高、元音共振峰和间距。只生成有声区间。
  function syllables(text,beat){
    const events=[];let start=0,i=0;
    const step=beat.gap*48;
    for(const ch of text){
      if(/[，。？！、…：；,.!?:;^\s]/u.test(ch)){start+=step*(/\s/.test(ch)?.5:1.6);continue;}
      const code=ch.codePointAt(0),seed=(Math.imul(code,97)+i*71)>>>0;
      const f=2**(beat.tone/12), pitch=[0,2,4,7,9,12][seed%6];
      let hz=300*f*2**(pitch/12),len=.08,pace=1;
      switch(beat.name){
        case '森林语':hz*=.82;len=.093;pace=.76+seed%7*.064;break;
        case '泡泡语':hz*=1.32;len=.07;pace=i%3===2?1.32:.78;break;
        case '低声咕哝':hz*=.47;len=.116;pace=1.14;break;
        case '哒哒哒':hz=615*f;len=.042;break;
        case '木鱼':hz=495*f;len=.076;pace=i%2?.84:1.16;break;
        case '机械键盘':hz=1100*f+(seed%11)*63;len=.036;pace=.85+seed%5*.065;break;
        case '像素跳音':hz*=1.45;len=.055;break;
        case '风铃':hz*=2;len=.26;break;
        case '水滴':hz*=1.2;len=.086;break;
        case '电报码':hz=780*f;len=(code%2?.35:.86)*beat.gap/1000;pace=code%2?.65:1.2;break;
      }
      events.push({start:Math.round(start),len:Math.round(rate*len),hz,seed});start+=step*pace;i++;
    }
    return events;
  }
  const sin=Math.sin;
  function synth(magic,from,to){
    const {beat,text}=magic, out=new Float32Array(to-from);
    const notes=magic.notes??=syllables(text,beat);
    // 最长音节是 380ms 间距下的长电报码。跳播只遍历相交的音节。
    let lo=0,hi=notes.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(notes[mid].start<from-rate*.38)lo=mid+1;else hi=mid;}
    for(let j=lo;j<notes.length;j++){
      const {start,len,hz,seed}=notes[j];
      if(start>=to)break;
      if(start+len<=from)continue;
      const form=[690,980,1350,1720,2180][seed%5]*tau;
      for(let i=Math.max(0,from-start),end=Math.min(len,to-start);i<end;i++){
        const t=i/rate,x=i/len,p=t*tau*hz;
        let a=0;
        switch(beat.name){
          case '森林语':case '低声咕哝':case '泡泡语':{
            const phase=p*(1+(.16-.27*x)*x);
            a=.57*sin(phase)+.23*sin(2*phase)+.2*sin(form*t+sin(phase)*1.8);break;
          }
          case '哒哒哒':a=(sin(p)+.5*sin(2.37*p))*Math.exp(-4*x);break;
          case '木鱼':a=(.72*sin(p)+.32*sin(1.52*p))*Math.exp(-3*x);break;
          case '机械键盘':a=(.58*sin(i*i*1.33+seed)+.42*sin(p))*Math.exp(-5*x)+.24*sin(p*.4)*Math.exp(-Math.abs(x-.59)*23);break;
          case '像素跳音':a=.55*(sin(p)>0?1:-1);break;
          case '风铃':a=(.7*sin(p)+.3*sin(2.68*p))*Math.exp(-3*x);break;
          case '水滴':a=sin(p*(1+.84*x))*Math.exp(-2.8*x);break;
          case '电报码':a=.62*sin(p);break;
        }
        out[start+i-from]+=a*Math.min(1,i/110,(len-i)/310)*beat.volume*.006;
      }
    }
    return out;
  }
  // 固定原时长的双窗移调。按绝对采样号读源，前后各留一个窗，回声读前两次反射。
  function process(input,origin,offset,length,fx){
    if(!fx)return input.subarray(offset,offset+length);
    const out=new Float32Array(length),win=1920,echo=fx.echo/100,delay=fx.name==='山谷'?12480:fx.name==='空灵呼唤'?8640:4560;
    const lead=echo?2*delay:0, wet=new Float32Array(length+lead),mix=fx.mix/100;
    const read=i=>{const j=Math.floor(i),f=i-j;return (input[j]||0)*(1-f)+(input[j+1]||0)*f;};
    const ratio=2**(fx.pitch/12);
    for(let k=-lead;k<length;k++){
      const i=k+offset,n=i+origin;if(n<0)continue;
      const t=n/rate,dry=input[i]||0;
      let r=ratio;
      if(fx.name==='五音不全')r*= [1,.79,1.26,.91,1.19,.67,1.02][Math.floor(t*6)%7];
      if(fx.name==='双生')r+=.012*sin(17*t);
      let v=dry;
      if(r!==1){
        const a=n%win,b=(a+win/2)%win,w=.5-.5*Math.cos(tau*a/win);
        v=read(i+(a-win/2)*(r-1))*w+read(i+(b-win/2)*(r-1))*(1-w);
      }
      switch(fx.name){
        case '机器人':v=Math.tanh(v*2.1)*(.27+.73*sin(tau*74*t));break;
        case '牛头人':v=Math.tanh(v*1.9)*(.83+.17*sin(tau*32*t));break;
        case '旧电台':v=Math.round(Math.tanh((v-read(i-12))*2.8)*32)/32;break;
        case '深海':v*=.69+.31*sin(16*t);break;
        case '星际通讯':v=Math.tanh(v*2)*(.4+.6*sin(tau*125*t))*(n%6700<5400?1:.15);break;
        case '颤音':v*=.59+.41*sin(tau*8*t);break;
      }
      wet[k+lead]=v;
      if(k>=0){
        if(echo)v=(v+echo*wet[k+delay]+echo*echo*.62*wet[k])/(1+echo*.5);
        out[k]=Math.max(-1,Math.min(1,dry+(v-dry)*mix));
      }
    }
    return out;
  }
  // 示例工程的三种音效和两段背景垫没有媒体文件。同一份短波形同时用于试听、实时播放和离线混音。
  const samples=new Map(),pcmCache=new Map(),audioURLs=new Map();
  const audioAlias=Object.freeze({
    'bgm:snow':'bgm:snow','音乐_雪夜':'bgm:snow',
    'bgm:tension':'bgm:tension','音乐_弦乐':'bgm:tension',
    'sfx:door':'sfx:door','音效_门':'sfx:door',
    'sfx:thunder':'sfx:thunder','音效_雷':'sfx:thunder',
    'sfx:paper':'sfx:paper','音效_翻页':'sfx:paper',
  });
  function sfxPCM(key){
    if(pcmCache.has(key))return pcmCache.get(key);
    const len=key==='sfx:door'?.5:key==='sfx:paper'?.2:1.2;
    const out=new Float32Array(Math.round(rate*len));
    let seed=7529,low=0;
    for(let i=0;i<out.length;i++){
      const t=i/rate,x=t/len;
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const noise=seed/2147483648-1;
      low+=.07*(noise-low);
      let v;
      if(key==='sfx:door'){
        const knock=t<.12?0:sin(tau*90*(t-.12))*Math.exp(-22*(t-.12));
        v=.7*sin(tau*180*t)*Math.exp(-20*t)+.63*knock+.24*low;
      }else if(key==='sfx:paper')v=(.35*noise+.1*sin(tau*1800*t))*sin(Math.PI*x);
      else v=2.4*low+.1*sin(tau*43*t);
      out[i]=Math.tanh(v)*Math.min(1,i/96)*(1-x)**1.6;
    }
    pcmCache.set(key,out);return out;
  }
  // 8 秒无缝循环垫：所有分音频率和慢速起伏都取整数周期，循环接点不跳相位。
  function bgmPCM(key){
    if(pcmCache.has(key))return pcmCache.get(key);
    const sr=24000,seconds=8,n=sr*seconds,out=new Float32Array(n);
    const root=key==='bgm:tension'?110:146.83;
    const voices=[['saw',root*.9994,.42],['tri',root*1.5,.35],['tri',root*2.01,.28]];
    for(const [wave,base,amp] of voices){
      const freq=Math.max(1,Math.round(base*seconds))/seconds;
      const top=Math.max(1,Math.floor(520/freq));
      for(let h=1;h<=top;h++){
        if(wave==='tri'&&h%2===0)continue;
        const f=freq*h,roll=1/(1+(f/420)**2),a=amp*roll/(wave==='tri'?h*h:h);
        if(a<1e-4)continue;
        const w0=tau*f/sr,phase=wave==='tri'?.7:0;
        for(let i=0;i<n;i++)out[i]+=a*sin(w0*i+phase);
      }
    }
    for(let i=0;i<n;i++){
      const t=i/sr,lfo=.78+.14*sin(tau*t/seconds+.4)+.08*sin(tau*(t/seconds)*2+1.7);
      out[i]*=lfo*.55;
    }
    let peak=0;for(const v of out)peak=Math.max(peak,Math.abs(v));
    if(peak>0)for(let i=0;i<n;i++)out[i]*=.22/peak;
    pcmCache.set(key,out);return out;
  }
  function wavURL(pcm,sr){
    const n=pcm.length,buf=new ArrayBuffer(44+n*2),v=new DataView(buf);
    const word=(o,w)=>{for(let i=0;i<w.length;i++)v.setUint8(o+i,w.charCodeAt(i));};
    word(0,'RIFF');v.setUint32(4,36+n*2,true);word(8,'WAVE');word(12,'fmt ');
    v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);
    v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);word(36,'data');v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++){const s=Math.max(-1,Math.min(1,pcm[i]));v.setInt16(44+i*2,s<0?s*32768:s*32767,true);}
    return URL.createObjectURL(new Blob([buf],{type:'audio/wav'}));
  }
  // 素材映射到 bgm:/sfx: 逻辑键时生成可播放的本地数据，不发出不存在的图片请求。
  function builtinAudioURL(key){
    const raw=String(key??'').trim();if(!raw)return '';
    const norm=audioAlias[raw]||audioAlias[raw.toLowerCase()];if(!norm)return '';
    if(audioURLs.has(norm))return audioURLs.get(norm);
    let url='';try{
      if(typeof URL!=='undefined'&&typeof Blob!=='undefined'&&URL.createObjectURL)url=wavURL(norm.startsWith('bgm:')?bgmPCM(norm):sfxPCM(norm),norm.startsWith('bgm:')?24000:rate);
    }catch{}
    audioURLs.set(norm,url);return url;
  }
  function builtinBuffer(ctx,key){
    const pcm=sfxPCM(key);
    if(samples.has(key))return samples.get(key);
    const buf=ctx.createBuffer(1,pcm.length,rate);buf.getChannelData(0).set(pcm);
    samples.set(key,buf);return buf;
  }
  const generated=m=>!!m?.beat&&(!m.asset||!!m.builtin);
  function render(ctx,magic,buf,from,length){
    const {fx,beat,asset}=magic;
    if(magic.builtin)buf=builtinBuffer(ctx,magic.builtin);
    const pad=fx?28000:0,origin=from-pad,to=from+length+(fx?2400:0);
    const channels=buf?Math.min(2,buf.numberOfChannels):1;
    const result=ctx.createBuffer(channels,length,rate);
    for(let ch=0;ch<channels;ch++){
      let input;
      if(beat&&!asset)input=synth(magic,origin,to);
      else{
        const source=buf.getChannelData(ch),scale=buf.sampleRate/rate*(asset?2**(beat.tone/12):1),gain=asset?beat.volume/100:1;
        input=new Float32Array(to-origin);
        if(scale===1&&!asset)input.set(source.subarray(Math.max(origin,0),Math.max(0,to)),Math.max(0,-origin));
        else for(let i=Math.max(0,origin);i<to&&i*scale<source.length;i++){
          const n=i*scale,j=Math.floor(n);input[i-origin]=gain*(source[j]+((source[j+1]||0)-source[j])*(n-j));
        }
      }
      result.copyToChannel(process(input,origin,pad,length,fx),ch);
    }
    return result;
  }
  MW.builtinAudioURL=builtinAudioURL;
  MW.SoundMagic={presets,beats,beatNames,beatAssetName,isAssetKey,parse,quote,format,hit,plan,rules,arrange,generated,render,rate,builtinAudioURL,poolText,pickPool,
    warnings(){rules();return cachedWarnings;},
    short,split,visual,writeInline,compatible,restore,definitions,definition,validName,combos,resolve,directives};
})(window.MW);
