import {installRules} from './rules_harness.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const scales=[];
function context(){const ctx={save(){},restore(){},translate(){},rotate(){},scale(x,y){scales.push([x,y]);},setTransform(){},clearRect(){},drawImage(){}};ctx.canvas={getContext:()=>ctx};return ctx;}
const MW={Stage:{compositeTools:{ease:(_,x)=>x,actFor:()=>null,drawTitleFx(){},look:()=>({})}},clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),Containers:{enabled:()=>true},FrameLayout:{separate(){}},S:{}};
await installRules(MW);
vm.runInNewContext(readFileSync(new URL('../frontend/js/scene-engine.js',import.meta.url),'utf8'),{window:{MW},document:{createElement:()=>({getContext:()=>context()})}});
const E=MW.SceneEngine;
const data={版本:1,帧率:30,图层:[{编号:1,类型:'文字',名称:'文字',素材:'测试',入点:0,出点:12,关键帧:[[0,960,540,100,0,100,'匀速']]}]};
let doc=E.decode('<compose>:name=翻转测试,time=(0,12),data='+JSON.stringify(data)),l=doc.layers[0];
E.setFlipKey(l,3,true,null);E.setFlipKey(l,6,null,true);E.setFlipKey(l,9,false,null);
const state=t=>JSON.parse(JSON.stringify(E.flipState(l,t)));
assert.deepEqual([state(2),state(3),state(6),state(9)],[{x:false,y:false},{x:true,y:false},{x:true,y:true},{x:false,y:true}]);
// 两个轴互相独立，回到更早的帧修改水平状态不会覆盖后面的垂直状态。
E.setFlipKey(l,1,true,null);assert.deepEqual(state(6),{x:true,y:true});
const line=E.encode(doc);assert.equal(JSON.parse(line.split(',data=')[1]).版本,2);doc=E.decode(line);l=doc.layers[0];assert.equal(E.encode(doc),line);
for(const [t,expected] of [[0,[1,1]],[3,[-1,1]],[6,[-1,-1]],[9,[1,-1]]]){
  scales.length=0;E.render(context(),doc,t);assert.deepEqual(scales.at(-1),expected);
}
const trimmed=structuredClone(l);E.trimFlipKeys(trimmed,5,11);trimmed.a=5;trimmed.b=11;
assert.deepEqual(JSON.parse(JSON.stringify(E.flipState(trimmed,5))),{x:true,y:false});
assert.deepEqual(JSON.parse(JSON.stringify(E.flipState(trimmed,6))),{x:true,y:true});
const trimmedAtKey=structuredClone(l);E.trimFlipKeys(trimmedAtKey,6,11);
assert.deepEqual(JSON.parse(JSON.stringify(E.flipState(trimmedAtKey,6))),{x:true,y:true});
const resized=structuredClone(doc);E.retime(resized,24);assert.equal(resized.layers[0].flipKeys.find(k=>k.y===true).t,13);
const old=JSON.parse(JSON.stringify(data));old.图层[0].镜像=true;
assert.deepEqual(JSON.parse(JSON.stringify(E.flipState(E.decode('<compose>:name=旧,time=(0,12),data='+JSON.stringify(old)).layers[0],0))),{x:true,y:false});
const bad=JSON.parse(JSON.stringify(data));bad.版本=2;bad.图层[0].翻转轨道=[[2,'yes',false]];
assert.throws(()=>E.decode('<compose>:name=坏数据,time=(0,12),data='+JSON.stringify(bad)),/翻转轨道数据无效/);
console.log('PASS 翻转独立状态、旧版镜像、渲染、裁剪、缩放时长和保存重开');
