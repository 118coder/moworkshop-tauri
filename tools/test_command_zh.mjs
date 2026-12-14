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
vm.runInNewContext(await (await fetch(base+'/js/command-zh.js')).text(), {window});
const z=window.MW.CommandZh, cat=await api('perf/catalog'), {doc}=await api('sample');
z.install(cat);
let fields=0, options=0;
function round(s,expected) {
  const zh=z.show(s);
  if (expected) assert.equal(zh,expected);
  assert.equal(z.read(zh),s,'回译失败：'+zh);
  return zh;
}
for (const [line,zh] of [
  ['<particle>:snow_m,amount','〈粒子〉：中雪，数量'],
  ['<particle>:snow_m,amount=110,layer=back','〈粒子〉：中雪，数量=110，图层=立绘后面'],
  ['<fx>:film,amount=0.7','〈特效〉：老电影，强度=0.7'],
  ['<camera>:push,amount=1.3','〈镜头〉：推近，倍率=1.3'],
  ['<at>:30,hold=40,track=1','〈定时〉：30，时长=40，轨道=1'],
  ['<particle>:stop,sakura','〈粒子〉：停止粒子，樱花'],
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
]) round(line,zh);
assert.equal(z.read('<粒子>:中雪,数量＝225，图层=立绘前面'),'<particle>:snow_m,amount=225,layer=front');
assert.equal(z.read('〈粒子〉：中雪，数量=35，速度=1.8'),'<particle>:snow_m,amount=35,speed=1.8');
const lines=[];
for (const e of cat.effects) {
  const params={};
  for(const p of [...e.macroParams,...e.params]) {
    if(p.default != null && p.default!=='') params[p.key]=String(p.default);
    const prefix=`<${e.tag}>:`+(e.tag==='title'?'测试|20|':e.tag==='video'?(e.kind?e.kind+',':'')+'test.mp4,':e.kind?e.kind+',':'');
    const text=prefix+p.key+'=';
    assert.ok(round(text).includes(p.name+'='),e.id+' '+p.key+' 未映射 '+round(text)); fields++;
    for(const o of p.options||[]) {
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
  assert.ok(zh.startsWith('〈'),e.id); lines.push(line);
}
for(const c of cat.commands) for(const line of c.lines) {round(line);lines.push(line);}
for(const line of doc.rgl.split('\n')) round(line);
console.log({effects:cat.effects.length,fields,options,commands:cat.commands.length});
doc.rgl+='\n'+lines.join('\n');
const view=z.showScript(doc.rgl);
assert.equal(z.readScript(view),doc.rgl);
const input={};z.load(input,doc.rgl);
input.value+='\n〈粒子〉：中雪，数量=123';
assert.equal(z.source(input),doc.rgl+'\n<particle>:snow_m,amount=123');
doc.rgl=z.source(input);
for(const format of ['rgl','rgl-echo']) {
  const out=await api('export',{doc,format,compat:false});
  assert.ok(!out.content.includes('〈粒子〉'));
  const back=await api('import',{kind:'echo',rgl:out.content,media:'',chars:''});
  assert.equal(back.rgl,doc.rgl);assert.equal(back.restored,out.commented||0);
  console.log(format,'原文一致，恢复扩展',back.restored);
}
