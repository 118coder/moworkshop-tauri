import {installRules} from './rules_harness.mjs';
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const images=new Map(),MW={S:{tl:{}},Stage:{compositeTools:{getImage:k=>images.get(k)}}};
await installRules(MW);
const sandbox={window:{MW},MW,console};vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('../frontend/js/frame-layout.js',import.meta.url),'utf8'),sandbox);
const C=MW.Coordinates,L=MW.FrameLayout;
let seed=431;const rnd=()=>((seed=(seed*1664525+1013904223)>>>0)/2**32);
for(let i=0;i<10000;i++){
 const w=100+rnd()*4000,h=100+rnd()*3000,z=.1+rnd()*4,fit=C.fit(w,h,1920,1080,z);
 assert.ok(Math.abs(fit.width/fit.height-16/9)<1e-12);
 const r={left:rnd()*600-300,top:rnd()*600-300,width:fit.width,height:fit.height};
 const x=rnd()*3000-300,y=rnd()*2000-300,p=C.fromClient(r,r.left+x*r.width/1920,r.top+y*r.height/1080);
 assert.ok(Math.abs(p[0]-x)<1e-8&&Math.abs(p[1]-y)<1e-8);
}
assert.equal(C.fromClient({width:0,height:0},5,6),null);
for(const shape of ['none','image','round'])for(const name of ['地点','任意名称']){
 const b={shape,persistent:true,media:name,x:0,y:0,w:1920,h:1080,textX:128,textY:32,fontSize:72,lineLimit:20,align:'left',text:'测'};
 const snapshot=JSON.stringify(b),out=L.bubbles({scene:{}},[b],[],[])[0];
 for(const key of ['x','y','w','h','textX','textY','fontSize','lineLimit','align'])assert.equal(out[key],b[key],key);
 assert.equal(JSON.stringify(b),snapshot);
}
images.set('large',{img:{naturalWidth:2400,naturalHeight:1400}});
const img={shape:'image',image:'large',imageScale:1.5,x:-128,y:80,w:0,h:0,textX:-32,textY:0};
const out=L.bubbles({scene:{}},[img],[],[])[0];
assert.equal(out.x,-128);assert.equal(out.y,80);assert.equal(out.w,3600);assert.equal(out.h,2100);
assert.equal(C.textOrigin(out).x,-32);assert.equal(C.textOrigin(out).y,0);
assert.equal(C.localPoint([556,276],[300,180]).join(','),'256,96');
console.log('PASS 10000次坐标往返、空视口、常驻气泡名称无关、透明/图片原坐标、超大底图不缩图、负坐标与零值、原始数据不变');