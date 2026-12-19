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
vm.runInNewContext(await (await fetch(base+'/js/command-zh.js')).text(), {window});
const z=window.MW.CommandZh, cat=await api('perf/catalog'), {doc}=await api('sample');
z.install(cat);
assert.equal(z.show('<background>:雪夜'),'<背景>:雪夜');
assert.equal(z.read('〈背景〉：雪夜'),'<background>:雪夜');
assert.equal(z.read('<背景>:雪夜'),'<background>:雪夜');
assert.equal(z.read('<AVG分段>'),'# mw-fragment');
assert.equal(z.show(z.read('〈AVG分段〉：回忆')),'<AVG分段>:回忆');
assert.equal(z.read('[甲]:说出<AVG分段>'),'[甲]:说出<AVG分段>');
let fields=0, options=0; const examples=[];
function round(s,expected) {
  const zh=z.show(s);
  if (expected) assert.equal(zh,expected);
  assert.equal(z.read(zh),s,'回译失败：'+zh);
  return zh;
}
for (const [line,zh] of [
  ['<particle>:snow_m,amount','<粒子>:中雪,数量'],
  ['<particle>:snow_m,amount=110,layer=back','<粒子>:中雪,数量=110,图层=立绘后面'],
  ['<fx>:film,amount=0.7','<特效>:老电影,强度=0.7'],
  ['<fx:shake=background>:strength=16,dur=24','<特效:震屏=背景>:力度=16,时长=24'],
  ['<camera>:push,amount=1.3','<镜头>:推近,倍率=1.3'],
  ['<at>:30,hold=40,track=1','<定时>:30,时长=40,轨道=1'],
  ['<particle>:stop,sakura','<粒子>:停止粒子,樱花'],
  ['<fx>:stop,film,ca'],['<fx>:grade=cold'],['<camera>:pan="20,70",shake=3'],
  ['<title>:amount,画中画，镜头=1|45|anim=pop,align=left'],
  ['<video>:insert,"E:/电影，测试/a,b=snow_m.mp4",loop=1,volume=32'],
  ['<video>:E:/雪，冬天.mp4,dur=40'],['<act>:nod,target=小雪'],
  ['<perf>:start,name=amount,click=wait,mustwatch=0'],
  ['<particle>:snow_m,tex="E:/a,，b.png",custom="a,b=1"'],
  ['  <set:speech_speed>:220  '],['<set:formula>:linear'],['<set:am_method_default>:<cross=20>'],
  ['<set:flag_01>:amount，雪'],['<move:amount>:(30,100)'],['<table:snow_m.default.Name>:light'],
  ['[amount]<cross=5>:snow_m,amount=110<w2w=4>{x;3}'],['<background><black_pass_up_major=28>:snow_m'],
  ['[KP]:这句〈粒子〉：中雪，数量=80 和 <particle>:snow_m,amount 都是台词'],
  ['# [摸工坊扩展] <particle>:snow_m,amount=110'],['<custom>:snow_m,amount=1'],['<BGM>:stop'],['<bgm>:stop'],
]) { examples.push(line); round(line,zh); }
examples.push('<background>:雪夜','[甲]:说出<AVG分段>','# [摸工坊扩展] <particle>:snow_m,amount=110','[KP]:这句〈粒子〉：中雪，数量=80 和 <particle>:snow_m,amount 都是台词');
assert.equal(z.read('<粒子>:中雪,数量＝225，图层=立绘前面'),'<particle>:snow_m,amount=225,layer=front');
assert.equal(z.read('〈粒子〉：中雪，数量=35，速度=1.8'),'<particle>:snow_m,amount=35,speed=1.8');
const lines=[]; const coverage=[];
for (const e of cat.effects) {
  const params={};
  for(const p of [...e.macroParams,...e.params]) {
    if(p.default != null && p.default!=='') params[p.key]=String(p.default);
    const prefix=`<${e.tag}>:`+(e.tag==='title'?'测试|20|':e.tag==='video'?(e.kind?e.kind+',':'')+'test.mp4,':e.kind?e.kind+',':'');
    const text=prefix+p.key+'=';
    coverage.push(text);
    assert.ok(round(text).includes(p.name+'='),e.id+' '+p.key+' 未映射 '+round(text)); fields++;
    for(const o of p.options||[]) {
      coverage.push(text+o.value);
      const result=round(text+o.value);
      assert.ok(result.endsWith('='+o.label),e.id+' '+p.key+' 选项未映射 '+result); options++;
    }
  }
  if(e.tag==='title') params.text='测试，amount';
  if(e.tag==='video') params.src='op,1.mp4';
  if(e.tag==='at') params.at='40';
  const {line}=await api('perf/render',{id:e.id,params});
  const zh=round(line);
  if(e.kind) assert.ok(zh.includes(e.name),e.id+' 名称未映射 '+zh);
  assert.ok(zh.startsWith('<'),e.id); lines.push(line);
}
for(const c of cat.commands) for(const line of c.lines) {round(line);lines.push(line);}
for(const line of doc.rgl.split('\n')) round(line);
console.log({effects:cat.effects.length,fields,options,commands:cat.commands.length});
// ---- 五种显示语言：标签、互动指令字段、全量往返 ----
assert.equal(JSON.stringify(z.languages().map(x=>x.id)),JSON.stringify(['raw','zh-CN','zh-TW','ja','ko']));
assert.equal(JSON.stringify(z.languages().map(x=>x.name)),JSON.stringify(['英语原生指令','中文简体指令','中文繁体指令','日语指令','韩语指令']));
const sample='<interactive>:mode=turn,weaken=dim';
for(const [code,expected] of [
  ['zh-CN','<互动>:模式=双人交替,弱化=变暗'],
  ['zh-TW','<互動>:模式=雙人交替,弱化=變暗'],
  ['ja','<インタラクティブ>:モード=二人交互,弱体化=暗転'],
  ['ko','<인터랙티브>:모드=2인 교대,약화=어둡게'],
  ['raw',sample],
]) {
  z.setLanguage(code,{emit:false});
  assert.equal(z.language(),code);
  assert.equal(z.show(sample),expected,code+' 互动指令映射');
}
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
const allLines=[...coverage,...examples,...lines,...doc.rgl.split(String.fromCharCode(10)),...ivNew.map(x=>x[0]),'<set:inline_method_apply>:animation','<interactive>:mode=turn,weaken=dim,host=KP,rate=2,dur=10','<interactive:host>:host=甲,major=left','<interactive:off>:','<interactive:mirror>:side=left,flip=1','<interactive:clear>:'];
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
input.value+='\n<粒子>:中雪,数量=123';
assert.equal(z.source(input),doc.rgl+'\n<particle>:snow_m,amount=123');
doc.rgl=z.source(input);
for(const format of ['rgl','rgl-echo']) {
  const out=await api('export',{doc,format,compat:false});
  assert.ok(!out.content.includes('〈粒子〉'));
  const back=await api('import',{kind:'echo',rgl:out.content,media:'',chars:''});
  assert.equal(back.rgl,doc.rgl);assert.equal(back.restored,out.commented||0);
  console.log(format,'原文一致，恢复扩展',back.restored);
}
