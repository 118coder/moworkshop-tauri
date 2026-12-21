// node tools/test_command_zh.mjs 18743   (使用正在运行的摸工坊服务；不保存工程)
import assert from 'node:assert/strict';
import vm from 'node:vm';
const base = 'http://127.0.0.1:' + (Number(process.argv[2]) || 8787);
async function api(route,body) {
  const r=await fetch(base+'/api/'+route,body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok) throw Error(await r.text());
  return r.json();
}
const window={MW:{}};
window.MW.emit=()=>{};
vm.runInNewContext(await (await fetch(base+'/js/domain/command-languages.js')).text(), {window});
vm.runInNewContext(await (await fetch(base+'/js/domain/sound-syntax.js')).text(), {window});
vm.runInNewContext(await (await fetch(base+'/js/domain/show-syntax.js')).text(), {window});
vm.runInNewContext(await (await fetch(base+'/js/command-zh.js')).text(), {window});
const z=window.MW.CommandZh, cat=await api('perf/catalog'), {doc}=await api('sample');
window.MW.S={perfCatalog:cat};
z.install(cat);
assert.equal(z.show('<background>:雪夜'),'<背景>:雪夜');
assert.equal(z.read('〈背景〉：雪夜'),'<background>:雪夜');
assert.equal(z.read('<背景>:雪夜'),'<background>:雪夜');
assert.equal(z.read('<AVG分段>'),'# mw-fragment');
assert.equal(z.show(z.read('〈AVG分段〉：回忆')),'<AVG分段>:回忆');
assert.equal(z.read('[甲]:说出<AVG分段>'),'[甲]:说出<AVG分段>');
assert.equal(z.show('<bgm>:stop'),'<背景音乐>:停止播放','小写 bgm 中文显示为背景音乐');
assert.equal(z.read('<背景音乐>:停止播放'),'<BGM>:stop','背景音乐回译到规范 BGM');
assert.equal(z.read('<背景音乐>:雪夜'),'<BGM>:雪夜');
assert.ok(!z.show('<BGM>:stop').includes('配乐') && !z.show('<bgm>:stop').includes('配乐'));
let fields=0, options=0; const examples=[];
function round(s,expected) {
  const zh=z.show(s);
  if (expected) assert.equal(zh,expected);
  assert.equal(z.read(zh),s,'回译失败：'+zh);
  return zh;
}
for (const [line,zh] of [
  ['<fx:particle.snow_m>:time=(0,0),amount=(110,110),layer=back','<特效:中雪>:时间=(0,0),数量=(110,110),图层=立绘后面'],
  ['<fx:fx.film>:amount=(0.7,0.7)','<特效:老电影>:强度=(0.7,0.7)'],
  ['<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy','<特效:震屏=背景>:时间=(0,24),力度=(16,16),方向=乱抖'],
  ['<fx:camera.push>:time=(0,45),amount=(1.3,1.3),ease=inout','<特效:推近>:时间=(0,45),倍率=(1.3,1.3),缓动=平滑'],
  ['<at>:time=(30,70),track=1','<定时>:时间=(30,70),轨道=1'],
  ['<fx:particle.stop>:','<特效:停止粒子>:'],
  ['<fx:fx.grade>:grade=cold','<特效:色调>:色调=冷'],
  ['<fx:fx.bars>:size=(120,120)','<特效:电影黑边>:黑边高度=(120,120)'],
  ['<fx:video.insert>:time=(0,0),src="E:/电影，测试/a,b=snow_m.mp4",loop=1,volume=(32,32)'],
  ['<fx:video.play>:time=(0,40),src=E:/雪.mp4'],
  ['<fx:fx.bgm.fade>:time=(0,30),mode=in','<特效:背景音乐淡入淡出>:时间=(0,30),方式=淡入'],
  ['<fx:fx.bgm.fade>:time=(0,45),mode=out','<特效:背景音乐淡入淡出>:时间=(0,45),方式=淡出'],
  ['<fx:fx.bgm.fade>:time=(0,60),mode=inout','<特效:背景音乐淡入淡出>:时间=(0,60),方式=淡入淡出'],
  ['<fx:act.nod>:time=(0,30),target=小雪'],
  ['<perf>:start,name=amount,click=wait,mustwatch=0'],
  ['<fx:prop.show>:name=怀表,pos=(1268,612)'],
  ['<fx:weather.rain>:amount=(0.35,0.35)'],
  ['<fx:weather.clear>:'],
  ['  <set:speech_speed>:220  '],['<set:formula>:linear'],['<set:am_method_default>:<cross=20>'],
  ['<set:flag_01>:amount，雪'],['<move:amount>:(30,100)'],['<table:snow_m.default.Name>:light'],
  ['[amount]<cross=5>:snow_m,amount=110<w2w=4>{x;3}'],['<background><black_pass_up_major=28>:snow_m'],
  ['[KP]:这句〈粒子〉：中雪，数量=80 和 <fx:particle.snow_m>:time=(0,0),amount=110,layer=front 都是台词'],
  ['# [摸工坊扩展] <fx:weather.rain>:amount=(0.35,0.35)'],['<custom>:snow_m,amount=1'],['<BGM>:stop'],
  ['<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>','<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>'],
  ['<全局:音效魔术=机器人 强度=90 音高=0 回声=8 句数=5>','<全局:音效魔术=机器人 强度=90 音高=0 回声=8 句数=5>'],
  ['<音效预设:夜巡=机器人 强度=75 音高=-3 回声=20 节奏音=森林语 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>','<音效预设:夜巡=机器人 强度=75 音高=-3 回声=20 节奏音=森林语 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>'],
  ['[KP]<节奏音=森林语 每几轮播放一次节奏音=2 模式=叠加><cross=3>:你好','[KP]<节奏音=森林语 每几轮播放一次节奏音=2 模式=叠加><交叉溶解=3>:你好'],
  ['# 节奏音:森林语 每几轮播放一次节奏音=3','# 节奏音:森林语 每几轮播放一次节奏音=3'],
  ['[甲]<音效魔术=机器人>:台词','[甲]<音效魔术=机器人>:台词'],
]) { examples.push(line); round(line,zh); }
examples.push('<background>:雪夜','[甲]:说出<AVG分段>','# [摸工坊扩展] <fx:weather.rain>:amount=(0.35,0.35)','[KP]:这句〈粒子〉：中雪，数量=80 和 <fx:particle.snow_m>:time=(0,0),amount=110,layer=front 都是台词');
assert.equal(z.read('<特效:中雪>:时间=(0,0),数量=(225,225),图层=立绘前面'),'<fx:particle.snow_m>:time=(0,0),amount=(225,225),layer=front');
assert.equal(z.read('<特效:中雪>:时间=(0,0),数量=(35,35),速度=1.8'),'<fx:particle.snow_m>:time=(0,0),amount=(35,35),speed=1.8');
const lines=[]; const coverage=[];
for (const e of cat.effects) {
  const params={};
  const fieldList=[...e.macroParams,...e.params];
  for(const p of fieldList){ if(p.default != null && p.default!=='') params[p.key]=String(p.default); }
  for(const p of fieldList) {
    let text='';
    if(e.tag==='at') continue;
    if((p.key==='dur'||p.key==='frames') && e.tag!=='perf') continue;
    if(e.tag==='perf'){
      const action=e.kind==='stop'?'stop':e.kind==='end'?'end':'start';
      text=`<perf>:${action},${p.key}=`;
    } else {
      const timed=e.timing==='timed';
      text=`<fx:${e.id}>:`+(timed?`time=(0,${e.defaultDur??24}),`:'')+p.key+'=';
    }
    coverage.push(text);
    const shown=round(text);
    assert.ok(shown.includes(p.name+'='),e.id+' '+p.key+' 未映射 '+shown); fields++;
    for(const o of p.options||[]) {
      coverage.push(text+o.value);
      const result=round(text+o.value);
      assert.ok(result.endsWith('='+o.label),e.id+' '+p.key+' 选项未映射 '+result); options++;
    }
  }
  if(e.tag==='title') params.text='测试，amount';
  if(e.tag==='video') params.src='op,1.mp4';
  if(e.tag==='layer') params.src='clip.png';
  if(e.tag==='at') params.at='40';
  const {line}=await api('perf/render',{id:e.id,params});
  const zh=round(line);
  if(e.kind) assert.ok(zh.includes(e.name),e.id+' 名称未映射 '+zh);
  assert.ok(zh.startsWith('<'),e.id); lines.push(line);
}

console.log({effects:cat.effects.length,fields,options,commands:cat.commands.length});
// ---- 五种显示语言：标签、互动指令字段、全量往返 ----
assert.equal(JSON.stringify(z.languages().map(x=>x.id)),JSON.stringify(['raw','zh-CN','zh-TW','ja','ko']));
assert.equal(JSON.stringify(z.languages().map(x=>x.name)),JSON.stringify(['英语原生指令','中文简体指令','中文繁体指令','日语指令','韩语指令']));
const sample='<interactive:turn>:weaken=dim';
for(const [code,expected] of [
  ['zh-CN','<互动:双人交替>:弱化=变暗'],
  ['zh-TW','<互動:雙人交替>:弱化=變暗'],
  ['ja','<インタラクティブ:二人交互>:弱体化=暗転'],
  ['ko','<인터랙티브:2인 교대>:약화=어둡게'],
  ['raw',sample],
]) {
  z.setLanguage(code,{emit:false});
  assert.equal(z.language(),code);
  assert.equal(z.show(sample),expected,code+' 互动指令映射');
}
// ---- 声音指令：英文原生语法与五种语言完整互译 ----
z.setLanguage('zh-CN',{emit:false});
const soundZh='<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>';
for(const [en,zh] of [
  ['<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>', soundZh],
  ['<global:soundmagic=机器人 mix=90 pitch=0 echo=8 count=5>','<全局:音效魔术=机器人 强度=90 音高=0 回声=8 句数=5>'],
  ['<soundpreset:nightwatch=机器人 mix=75 pitch=-3 echo=20 beat=森林语 every=3 first=3 mode=replace>','<音效预设:nightwatch=机器人 强度=75 音高=-3 回声=20 节奏音=森林语 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>'],
  ['<global:beat=off>','<全局:节奏音=关闭>'],
  ['<global:soundmagic=original>','<全局:音效魔术=原声>'],
  ['# beat:森林语 every=3','# 节奏音:森林语 每几轮播放一次节奏音=3'],
  ['[KP]<beat=森林语 every=2 mode=overlay>:你好','[KP]<节奏音=森林语 每几轮播放一次节奏音=2 模式=叠加>:你好'],
]) {
  assert.equal(z.show(en),zh,'英文原生语法 → 简中：'+en);
  assert.equal(z.read(en),zh,'英文原生语法 → 回译：'+en);
}
const randomZh='<全局:节奏音=随机打字音(森林语,木鱼) 每几轮播放一次节奏音=2 从第几句开始=1 模式=叠加>';
const randomEn='<global:beat=random(forest,woodfish) every=2 first=1 mode=overlay>';
assert.equal(z.show(randomEn),randomZh,'英文随机打字音 → 简中');
assert.equal(z.read(randomEn),randomZh,'英文随机打字音 → 简中回读');
for(const [code,expected] of [
  ['zh-CN', randomZh],
  ['zh-TW','<全域:節奏音=隨機打字音(森林語,木魚) 每幾輪播放一次節奏音=2 從第幾句開始=1 模式=疊加>'],
  ['ja','<グローバル:リズム音=ランダムタイプ音(森の言葉,木魚) 何回ごとにリズム音を再生=2 何句目から=1 モード=重ね>'],
  ['ko','<전역:리듬음=랜덤타자음(숲의말,목어) 몇주기마다리듬음재생=2 몇번째문장부터=1 모드=겹치기>'],
]) {
  z.setLanguage(code,{emit:false});
  assert.equal(z.show(randomZh),expected,'随机打字音映射 '+code);
  assert.equal(z.read(expected),randomZh,'随机打字音回译 '+code);
}
z.setLanguage('raw',{emit:false});
assert.equal(z.show(randomZh),randomEn);
assert.equal(z.read(randomEn),randomZh);
z.setLanguage('zh-CN',{emit:false});
z.setLanguage('raw',{emit:false});
assert.equal(z.show(soundZh),'<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>');
assert.equal(z.read('<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>'),soundZh);
for(const [code,expected] of [
  ['zh-CN', soundZh],
  ['zh-TW','<全域:節奏音=键盘咔咔打字 每幾輪播放一次節奏音=3 從第幾句開始=3 模式=替換>'],
  ['ja','<グローバル:リズム音=键盘咔咔打字 何回ごとにリズム音を再生=3 何句目から=3 モード=置換>'],
  ['ko','<전역:리듬음=键盘咔咔打字 몇주기마다리듬음재생=3 몇번째문장부터=3 모드=교체>'],
  ['raw','<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>'],
]) {
  z.setLanguage(code,{emit:false});
  assert.equal(z.show(soundZh),expected,'声音指令映射 '+code);
  assert.equal(z.read(expected),soundZh,'声音指令回译 '+code);
}
// ---- 统一特效动作：<特效:动作=目标>:时间=(开始,结束),参数=(范围),参数=值 ---- 旧标签不再兼容
z.setLanguage('zh-CN',{emit:false});
const showExamples=[
  ['<fx:fx.flash>:time=(0,18),amount=(0.8,0.8),color=#ff0000','<特效:闪白>:时间=(0,18),强度=(0.8,0.8),颜色=#ff0000'],
  ['<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy','<特效:震屏=背景>:时间=(0,24),力度=(16,16),方向=乱抖'],
  ['<fx:camera.push>:time=(0,45),amount=(1.3,1.3),ease=inout','<特效:推近>:时间=(0,45),倍率=(1.3,1.3),缓动=平滑'],
  ['<fx:particle.snow_m>:time=(0,120),amount=(80,80),layer=front,area=full','<特效:中雪>:时间=(0,120),数量=(80,80),图层=立绘前面,范围=整个画面'],
  ['<fx:fx.clear>:','<特效:清除画面效果>:'],
  ['<fx:weather.rain>:amount=(0.35,0.35)','<特效:下雨>:强度=(0.35,0.35)'],
  ['<fx:prop.show>:name=怀表,pos=(1268,612)','<特效:显示道具>:名称=怀表,位置=(1268,612)'],
  ['<fx:weather.clear>:','<特效:清除天气>:'],
];
for(const [internal,zh] of showExamples){
  assert.equal(z.show(internal),zh,'统一特效显示 '+internal);
  assert.equal(z.read(zh),internal,'统一特效回译 '+zh);
}
assert.equal(z.show('<camera>:push=1.12'),'<camera>:push=1.12');
assert.equal(z.show('<particle>:snow_m,amount=110'),'<particle>:snow_m,amount=110');
const showRoundtrip=[
  ...showExamples.map(x=>x[0]),
  '<fx:text.title>:time=(0,90),size=(72,72),text=你好,align=center,anim=fade',
  '<fx:video.insert>:time=(0,150),scale=(0.4,0.4),src=@/video/a.mp4',
  '<fx:fx.bgm.fade>:time=(0,30),mode=in',
];
for(const code of ['zh-TW','ja','ko','raw']) {
  z.setLanguage(code,{emit:false});
  for(const line of showRoundtrip){
    const shown=z.show(line);
    assert.equal(z.read(shown),line,code+' 统一特效回译失败：'+line+' -> '+shown+' -> '+z.read(shown));
  }
}
z.setLanguage('zh-CN',{emit:false});

// ---- 其他新增语法也保持可读命名：定时/演出段/演出模板/互动/声音 ----
z.setLanguage('zh-CN',{emit:false});
assert.equal(z.show('<at>:time=(30,70),track=1'),'<定时>:时间=(30,70),轨道=1');
assert.equal(z.read('<定时>:时间=(30,70),轨道=1'),'<at>:time=(30,70),track=1');
assert.equal(z.show('<perf>:start,name=雨夜,loop=1,click=wait,mustwatch=0'),'<演出段>:开始演出,名称=雨夜,后台循环=开,结束后=等待点击,强制必看=否');
assert.equal(z.read('<演出段>:开始演出,名称=雨夜,后台循环=开,结束后=等待点击,强制必看=否'),'<perf>:start,name=雨夜,loop=1,click=wait,mustwatch=0');
assert.equal(z.show('<perf>:end'),'<演出段>:演出结束');
assert.equal(z.read('<演出段>:演出结束'),'<perf>:end');
const composeLine='<compose>:name=夜雨,time=(0,120),data={"版本":2,"帧率":30,"图层":[]}';
const composeZh='<演出模板>:名称=夜雨,时间=(0,120),数据={"版本":2,"帧率":30,"图层":[]}';
assert.equal(z.show(composeLine),composeZh);
assert.equal(z.read(composeZh),composeLine);
for(const code of ['zh-TW','ja','ko','raw']) {
  z.setLanguage(code,{emit:false});
  assert.equal(z.read(z.show(composeLine)),composeLine,code+' 演出模板往返');
  assert.equal(z.read(z.show('<at>:time=(30,70),track=1')),'<at>:time=(30,70),track=1',code+' 定时往返');
  assert.equal(z.read(z.show('<perf>:start,name=雨夜,loop=1,click=wait,mustwatch=0')),'<perf>:start,name=雨夜,loop=1,click=wait,mustwatch=0',code+' 演出段往返');
}
z.setLanguage('zh-CN',{emit:false});

// ---- 内置名称（预设/节奏音/组合）五语言别名、互动别名、参数化方法与气泡内嵌方法 ----
const soundNameCases=[
  ['<全局:音效魔术=机器人 强度=90>',{
    'zh-CN':'<全局:音效魔术=机器人 强度=90>','zh-TW':'<全域:音效魔術=機器人 強度=90>',
    ja:'<グローバル:サウンドマジック=ロボット 強度=90>',ko:'<전역:사운드매직=로봇 강도=90>',
    raw:'<global:soundmagic=robot mix=90>'}],
  ['<全局:节奏音=森林语 每几轮播放一次节奏音=3 模式=替换>',{
    'zh-CN':'<全局:节奏音=森林语 每几轮播放一次节奏音=3 模式=替换>','zh-TW':'<全域:節奏音=森林語 每幾輪播放一次節奏音=3 模式=替換>',
    ja:'<グローバル:リズム音=森の言葉 何回ごとにリズム音を再生=3 モード=置換>',ko:'<전역:리듬음=숲의말 몇주기마다리듬음재생=3 모드=교체>',
    raw:'<global:beat=forest every=3 mode=replace>'}],
  ['<音效预设:夜巡=机器人 强度=75 节奏音=森林语 每几轮播放一次节奏音=3>',{
    'zh-CN':'<音效预设:夜巡=机器人 强度=75 节奏音=森林语 每几轮播放一次节奏音=3>',
    'zh-TW':'<音效預設:夜巡=機器人 強度=75 節奏音=森林語 每幾輪播放一次節奏音=3>',
    ja:'<サウンドプリセット:夜巡=ロボット 強度=75 リズム音=森の言葉 何回ごとにリズム音を再生=3>',
    ko:'<사운드프리셋:夜巡=로봇 강도=75 리듬음=숲의말 몇주기마다리듬음재생=3>',
    raw:'<soundpreset:夜巡=robot mix=75 beat=forest every=3>'}],
  ['<全局:音效魔术=林间精灵>',{
    'zh-CN':'<全局:音效魔术=林间精灵>','zh-TW':'<全域:音效魔術=林間精靈>',
    ja:'<グローバル:サウンドマジック=森の精霊>',ko:'<전역:사운드매직=숲의정령>',
    raw:'<global:soundmagic=forest-spirit>'}]
];
for(const [line,expect] of soundNameCases){
  for(const [lang,want] of Object.entries(expect)){
    z.setLanguage(lang,{emit:false});
    assert.equal(z.show(line),want,`${lang} 内置声音名显示 ${line}`);
    assert.equal(z.read(want),line,`${lang} 内置声音名回译 ${line}`);
  }
}
z.setLanguage('zh-CN',{emit:false});
assert.equal(z.show('<global:beat=forest every=3 first=3 mode=replace>'),'<全局:节奏音=森林语 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>');
assert.equal(z.show('<soundpreset:nightwatch=minotaur mix=75 beat=forest every=3>'),'<音效预设:nightwatch=牛头人 强度=75 节奏音=森林语 每几轮播放一次节奏音=3>');
for(const [line,zh] of [
  ['<interactive:flip>:side=left,flip=1','<互动:翻转>:方位=左,翻转=开启'],
  ['<interactive:exit>:target=甲','<互动:退场>:目标=甲'],
  ['<interactive:normal>:','<互动:普通>:'],
  ['<background><DG45_shake10=30>:x','<背景><方向45·震屏10=30>:x'],
  ['<bubble>:气泡("","",<w2w=1>)','<气泡>:气泡("","",<逐字=1>)'],
]){
  assert.equal(z.show(line),zh,'互动/方法映射：'+line);
  assert.equal(z.read(zh),line,'互动/方法回译：'+zh);
}
assert.equal(z.show('<interactive:turn2>:'),'<互动:双人交替>:');
assert.equal(z.show('<set:dialog_mode>:on'),'<设置:对话模式>:交替');
assert.equal(z.read('<设置:对话模式>:交替'),'<set:dialog_mode>:turn');
assert.equal(z.show('<set:seat_system>:new'),'<设置:同场席位制>:同场双席制');
assert.equal(z.read('<设置:同场席位制>:同场双席制'),'<set:seat_system>:double');
for(const [lang,want] of [['zh-TW','<互動:翻轉>:方位=左,翻轉=開啟'],['ja','<インタラクティブ:反転>:方向=左,反転=オン'],['ko','<인터랙티브:반전>:방위=왼쪽,반전=켜기']]){
  z.setLanguage(lang,{emit:false});
  assert.equal(z.show('<interactive:flip>:side=left,flip=1'),want,lang+' flip 映射');
  assert.equal(z.read(want),'<interactive:flip>:side=left,flip=1',lang+' flip 回译');
}
z.setLanguage('zh-CN',{emit:false});
// ---- 归一化互动语法与 ASCII 标点 ----
z.setLanguage('zh-CN',{emit:false});
const named='<interactive:host>:host=甲,major=left';
assert.equal(z.show(named),'<互动:主角模式>:主角=甲,主角侧=左');
assert.equal(z.read('<互动:主角模式>:主角=甲,主角侧=左'),named);
assert.equal(z.show('<interactive:mirror>:side=left,flip=1'),'<互动:镜像翻转>:方位=左,翻转=开启');
assert.equal(z.show('<interactive:clear>:'),'<互动:立绘退场>:');
for(const [code,expected] of [
  ['zh-CN','<互动:退出互动模式>:'],
  ['zh-TW','<互動:退出互動模式>:'],
  ['ja','<インタラクティブ:インタラクティブ終了>:'],
  ['ko','<인터랙티브:인터랙티브 종료>:'],
]) {
  z.setLanguage(code,{emit:false});
  assert.equal(z.show('<interactive:off>:'),expected,code+' 退出互动模式映射');
  assert.equal(z.read(expected),'<interactive:off>:',code+' 退出互动模式回译');
}
// ---- 多人交替：三人到十人，五种语言都要能显示并原样回译 ----
z.setLanguage('zh-CN',{emit:false});
assert.equal(z.show('<interactive:turn3>:weaken=blur,back=60'),'<互动:三人交替>:弱化=模糊,后退距离=60');
assert.equal(z.read('<互动:三人交替>:弱化=模糊,后退距离=60'),'<interactive:turn3>:weaken=blur,back=60');
assert.equal(z.show('<interactive:turn10>:'),'<互动:十人交替>:');
assert.equal(z.show('<interactive:turn3>:major=right'),'<互动:三人交替>:首位站位=右');
assert.equal(z.read('<互动:三人交替>:首位站位=右'),'<interactive:turn3>:major=right');
for (const [code, third] of [
  ['zh-CN','<互动:三人交替>:'], ['zh-TW','<互動:三人交替>:'], ['ja','<インタラクティブ:三人交互>:'], ['ko','<인터랙티브:3인 교대>:'],
]) {
  z.setLanguage(code,{emit:false});
  assert.equal(z.show('<interactive:turn3>:'), third, code + ' 三人交替映射');
  assert.equal(z.read(third), '<interactive:turn3>:', code + ' 三人交替回译');
  for (let n = 3; n <= 10; n++) {
    const line = `<interactive:turn${n}>:major=right`;
    const shown = z.show(line);
    assert.equal(z.read(shown), line, code + ` turn${n} 回译失败：` + shown);
    assert.ok(!/[：，〈〉]/.test(shown), code + ' 多人交替显示应保持英文符号：' + shown);
  }
}
// ---- 新用户语法：开/关/设置 与同场单席制/双席制 ----
z.setLanguage('zh-CN',{emit:false});
const ivNew=[
  ['<interactive:turn>:on','<互动:双人交替>:开'],
  ['<interactive:turn>:off','<互动:双人交替>:关'],
  ['<interactive:turn3>:on','<互动:三人交替>:开'],
  ['<interactive:host>:on','<互动:主角模式>:开'],
  ['<interactive:turn:settings>:major=left,weaken=dim','<互动:双人交替:设置>:首位站位=左,弱化=变暗'],
  ['<interactive:host:settings>:host=甲,major=right','<互动:主角模式:设置>:主角=甲,主角侧=右'],
  ['<interactive:settings>:single','<互动:设置>:同场单席制'],
  ['<interactive:settings>:double','<互动:设置>:同场双席制'],
];
for(const [line,zh] of ivNew){assert.equal(z.show(line),zh);assert.equal(z.read(zh),line);}
assert.equal(z.read('<互动:设置>:同场双席制'),'<interactive:settings>:double');
z.setLanguage('raw',{emit:false});
assert.equal(z.show('<interactive:turn6>:'),'<interactive:turn6>:');
const punct=['<background>:snow','<set:speech_speed>:220','<interactive:host>:host=甲,major=left'].join(String.fromCharCode(10));
for(const code of ['zh-CN','zh-TW','ja','ko']) {
  z.setLanguage(code,{emit:false});
  const sh=z.show(punct);
  assert.ok(!/[：，〈〉]/.test(sh), code+' 指令显示应保持英文符号：'+sh);
  assert.equal(z.read(sh),punct,code+' ASCII 标点回译');
}
z.setLanguage('zh-CN',{emit:false});
// 旧简写 每= / 首= 仍能读取并显示为新参数名；英文原生语法仍是 every / first。
z.setLanguage('zh-CN',{emit:false});
assert.equal(z.show('<全局:节奏音=键盘咔咔打字 每=3 首=3 模式=替换>'), '<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>');
assert.equal(z.read('<全局:节奏音=键盘咔咔打字 每=3 首=3 模式=替换>'), '<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>');
assert.equal(z.show('# 节奏音:森林语 每=3 首=2'), '# 节奏音:森林语 每几轮播放一次节奏音=3 从第几句开始=2');
z.setLanguage('raw',{emit:false});
assert.equal(z.show('<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>'), '<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>');
assert.equal(z.read('<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>'), '<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>');
z.setLanguage('zh-CN',{emit:false});
const allLines=[...coverage,...examples,...lines,...doc.rgl.split(String.fromCharCode(10)),...ivNew.map(x=>x[0]),'<set:inline_method_apply>:animation','<interactive:turn>:weaken=dim,host=KP,rate=2,dur=10','<interactive:host>:host=甲,major=left','<interactive:off>:','<interactive:mirror>:side=left,flip=1','<interactive:clear>:','<interactive:flip>:side=left,flip=1','<interactive:exit>:target=甲','<interactive:normal>:','<set:seat_system>:double','<background><DG45_shake10=30>:x','<bubble>:气泡("","",<w2w=1>)','<全局:音效魔术=机器人 强度=90>','<全局:节奏音=森林语 每几轮播放一次节奏音=3 模式=替换>',randomZh,composeLine,...showExamples.map(x=>x[0]),'<音效预设:夜巡=机器人 强度=75 节奏音=森林语 每几轮播放一次节奏音=3>'];
for(const code of ['zh-CN','zh-TW','ja','ko','raw']) {
  z.setLanguage(code,{emit:false});
  let n=0;
  for(const line of allLines) {
    const shown=z.show(line);
    assert.equal(z.read(shown),line,code+' 回译失败：'+line+' -> '+shown+' -> '+z.read(shown));
    n++;
  }
  console.log('语言往返',code,n);
}
z.setLanguage('zh-CN',{emit:false});
doc.rgl+='\n'+lines.join('\n');
const view=z.showScript(doc.rgl);
assert.equal(z.readScript(view),doc.rgl);
const input={};z.load(input,doc.rgl);
input.value+='\n<特效:中雪>:时间=(0,0),数量=(123,123)';
assert.equal(z.source(input),doc.rgl+'\n<fx:particle.snow_m>:time=(0,0),amount=(123,123)');
doc.rgl=z.source(input);
for(const format of ['rgl','rgl-echo']) {
  const out=await api('export',{doc,format,compat:false});
  assert.ok(!out.content.includes('〈粒子〉'));
  const back=await api('import',{kind:'echo',rgl:out.content,media:'',chars:''});
  assert.equal(back.rgl,doc.rgl);assert.equal(back.restored,out.commented||0);
  console.log(format,'原文一致，恢复扩展',back.restored);
}
