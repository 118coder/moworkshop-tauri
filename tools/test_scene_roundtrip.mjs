import {installRules} from './rules_harness.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const MW={Stage:{compositeTools:{ease:(_,x)=>x}},clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),Containers:{enabled:()=>true}};
await installRules(MW);
vm.runInNewContext(readFileSync(new URL('../frontend/js/scene-engine.js',import.meta.url),'utf8'),{window:{MW},structuredClone});
const E=MW.SceneEngine;
const payload={版本:1,帧率:30,未来设置:{mode:'future'},图层:[{编号:1,名称:'效果',类型:'效果',预设:'future.unknown',入点:0,出点:30,参数:{strength:'2','future-flag':{nested:true}},关键帧:[[0,960,540,100,0,100,'匀速',{strength:2,future:{curve:'new'}},{futureTail:true}],[20,960,540,100,0,100,'匀速',{strength:6}]],未来字段:{x:1}}]};
const line='<compose>:name=测试,time=(0,30),data='+JSON.stringify(payload);
const doc=E.decode(line);
assert.equal(doc.schemaVersion,2);
assert.ok(doc.docId && doc.docId.length>4,'旧 v1 解码后必须补齐 docId');
assert.ok(doc.layers[0].uid,'旧 v1 解码后必须补齐图层 uid');
assert.ok(doc.layers[0].keys.every(k=>k.kid),'旧 v1 解码后必须补齐关键帧 kid');
const stable={docId:doc.docId,uid:doc.layers[0].uid,kids:Array.from(doc.layers[0].keys,k=>k.kid)};
assert.equal(E.pose(doc.layers[0],10).v.strength,4);
doc.layers[0].name='已编辑';
const result=JSON.parse(E.encode(doc).split(',data=')[1]);
assert.equal(result.版本,2);
assert.equal(result.schemaVersion,2);
assert.equal(result.docId,stable.docId);
assert.equal(result.图层[0].uid,stable.uid);
assert.equal(JSON.stringify(result.图层[0].关键帧编号),JSON.stringify(stable.kids));
assert.deepEqual(result.未来设置,payload.未来设置);
assert.deepEqual(result.图层[0].未来字段,payload.图层[0].未来字段);
assert.deepEqual(result.图层[0].关键帧[0][7].future,{curve:'new'});
assert.deepEqual(result.图层[0].关键帧[0][8],{futureTail:true});
assert.deepEqual(result.图层[0].参数['future-flag'],{nested:true});
assert.equal(result.图层[0].预设,'future.unknown');
assert.equal(result.图层[0].名称,'已编辑');
const again=E.decode(E.encode(doc));
assert.equal(again.docId,stable.docId);
assert.equal(again.layers[0].uid,stable.uid);
assert.equal(JSON.stringify(Array.from(again.layers[0].keys,k=>k.kid)),JSON.stringify(stable.kids));
assert.equal(E.encode(again),E.encode(doc));
console.log('PASS v1 模板升级 schemaVersion2 稳定编号、扩展字段、未知效果、参数关键帧及重复保存');

// 外部控制与区域元数据随模板保存并还原
const withMeta={...doc,controls:[{id:'ctl-1',name:'强度',value:12,min:-10,max:20,step:1,targets:[{layer:1,prop:'x',scale:1,offset:0}]}],regions:[{id:'rgn-1',name:'停留',kind:'stretch',start:0,end:20}]};
const metaPayload=JSON.parse(E.encode(withMeta).split(',data=')[1]);
assert.equal(metaPayload.controls[0].name,'强度');
assert.equal(metaPayload.regions[0].kind,'stretch');
const metaDoc=E.decode(E.encode(withMeta));
assert.equal(metaDoc.controls.length,1);
assert.equal(metaDoc.regions[0].end,20);
console.log('PASS schemaVersion2 controls/regions 持久化');

// 复制图层必须换新 uid 与 kid
const dupDoc={n:30,fps:30,docId:'doc-dup',layers:[{id:1,uid:'layer-origin',a:0,b:30,type:'角色',src:'bai-normal',p:{},extra:{},target:0,parent:0,keys:[{t:0,x:100,y:200,s:100,r:0,o:100,e:'平滑',kid:'key-origin'}]}],markers:[]};
const copy=E.duplicate(dupDoc,dupDoc.layers[0],false);
assert.notEqual(copy.uid,'layer-origin');
assert.notEqual(copy.keys[0].kid,'key-origin');
console.log('PASS 复制图层重新生成稳定 uid/kid');

// The editor attaches parameter animation after inserting the key.
const original={t:0,x:960,y:540,s:100,r:0,o:100,e:'匀速',v:{value:0}};
const authoring={keys:[original]},inserted=E.pose(authoring,8);
E.setKey(authoring,inserted);inserted.v.value=120;
assert.strictEqual(authoring.keys[0],original);
assert.strictEqual(authoring.keys[1],inserted);
assert.equal(E.pose(authoring,8).v.value,120);
console.log('PASS Rust bridge preserves authored key identity and later parameter edits');
