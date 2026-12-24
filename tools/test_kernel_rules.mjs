import assert from 'node:assert/strict';import fs from 'node:fs';import {installRules} from './rules_harness.mjs';
const MW={};await installRules(MW);const call=(op,args={})=>MW.Rules.call(op,args);
const rules=fs.readFileSync(new URL('../crates/kernel/src/rules.rs',import.meta.url),'utf8');
const inputs=[...rules.split('pub fn revision()')[1].split('] {')[0].matchAll(/include_str!\("([\w./-]+)"\)/g)].map(m=>m[1]);
for(const file of ['rules.rs','richtext.rs','layout.rs','model.rs','media.rs','motion.rs','formulas.rs'])assert.ok(inputs.includes(file),file);
let hash=14695981039346656037n;for(const f of inputs)for(const b of fs.readFileSync(new URL('../crates/kernel/src/'+f,import.meta.url))){if(b===13)continue;hash^=BigInt(b);hash=BigInt.asUintN(64,hash*1099511628211n);}
assert.equal(call('catalog').revision,hash.toString(16).padStart(16,'0'),'WASM must be rebuilt when shared Rust sources change');
const style=call('textStyle',{type:'StrokeText',args:{edge_color:[0,0,0,255],edge_width:3,color:[255,255,255,128]}});assert.equal(style.strokeWidth,3);assert.equal(style.strokeColor,'rgba(0,0,0,1)');assert.equal(style.dx,0);assert.equal(style.dy,0);
assert.equal(call('textStyle',{type:'RichText',args:{}}).strokeWidth,0);assert.equal(call('textStyle',{type:'StrokeText',args:{edge_width:0}}).strokeWidth,0);
for(const [projection,dx,dy] of [['NE',3,-3],['SW',-3,3],['C',0,0]]){const s=call('textStyle',{type:'StrokeText',args:{projection,edge_width:3}});assert.equal(s.dx,dx);assert.equal(s.dy,dy);}
for(const blend of ['multiply','screen','overlay','color-burn','exclusion','hue','saturation','color','luminosity','lighter']){assert.equal(call('textStyle',{type:'Text',args:{fx_blend:blend}}).blend,blend);}
const fx=call('textStyle',{type:'Text',args:{fx_strokes:[[[0,0,0,255],8,'C',100],[[255,0,0,255],3,'SW',50]],fx_shadow:[[0,0,0,255],4,5,6,60],fx_glow:[[255,255,255,255],7,40],fx_opacity:70}});assert.equal(fx.strokes.length,2);assert.equal(fx.strokes[1].dy,3);assert.equal(fx.shadow.dx,4);assert.equal(fx.shadow.opacity,60);assert.equal(fx.glow.size,7);assert.equal(fx.glow.opacity,40);assert.equal(fx.opacity,70);
const spans=call('richText',{text:'[b]粗[/b][i]斜[/i][u]线[/u][x]删[/x][fg:#ff0000]红[/fg][bg:#123456]底[/bg][fs:60]大[/fs][a]原'});for(const [text,field,value] of [['粗','bold',true],['斜','italic',true],['线','underline',true],['删','strike',true],['红','fg','#ff0000'],['底','bg','#123456'],['大','fs',60],['原','bold',false]])assert.equal(spans.find(s=>s.text===text)?.[field],value);
const doc=call('decode',{line:'<compose>:name=测试,time=(0,20),data='+JSON.stringify({版本:2,帧率:30,未知:{保留:1},图层:[{编号:1,类型:'文字',入点:0,出点:20,关键帧:[[0,0,0,100,0,100,'匀速'],[19,100,0,100,0,100,'保持']]}]})});
assert.deepEqual(call('decode',{line:call('encode',{doc})}),doc);
for(const op of ['retimeRegion'])assert.throws(()=>call(op,{doc,n:10,a:12,b:8,mode:'stretch'}));
const cycle=[{id:1,type:'组合',parent:2},{id:2,type:'组合',parent:1}];assert.throws(()=>call('validateGroups',{layers:cycle}));
assert.throws(()=>call('decode',{line:'<compose>:name=错误,time=(0,12),data={"版本":9,"图层":[]}'}));
assert.throws(()=>call('frame',{n:0,value:1}));assert.throws(()=>call('finite',{value:2,lo:10,hi:0}));
assert.equal(call('decode',{line:'<compose>:name=兼容数字,time=(0,12),data={"版本":2.0,"图层":[{"编号":1.0,"类型":"文字","关键帧":[[0,960,540]]}]}'}).layers[0].id,1);
assert.ok(call('richText',{text:'前[heart]后',glyphs:{heart:'icon.png'}}).some(s=>s.icon==='icon.png'));
for(const name of call('catalog').easings)for(const p of [0,.01,.2,.5,.8,.99,1])assert.ok(Math.abs(MW.Rules.ease(name,p)-call('ease',{name,p}))<1e-12);
const golden=JSON.parse(fs.readFileSync(new URL('./fixtures/easing_contract.json',import.meta.url)));for(const [name,values] of Object.entries(golden.curves))golden.p.forEach((p,i)=>assert.ok(Math.abs(MW.Rules.ease(name,p)-values[i])<1e-12,name+' '+p));
const geometry={op:'bubbleGeometry',name:'标尺',media:`锚 = Pos(60,50)
字 = Text(fontsize=28,line_limit=27)
标尺 = Bubble(filepath='board.png',scale=0.5,Main_Text=$字,pos=$锚,mt_pos=(582,16),mt_rotate=90,align='center',line_distance=1.5,line_num_est=1)`};
const g=call(geometry.op,geometry);
assert.deepEqual([g.x,g.y,g.imageScale,g.textX,g.textY,g.textRotate,g.fontSize,g.lineLimit,g.align,g.lineDistance,g.lineNumEst],[60,50,.5,582,16,90,28,27,'center',1.5,1]);
const transitionCases=[];
for(const formula of call('catalog').echoFormulas){
  for(const dur of [0,1,2,5,24])for(const frame of [-2,0,1,4,17,25]){
    const params={formula,dur,frame,begin:1,end:0};
    assert.equal(MW.Rules.echoSample(formula,1,0,dur,frame),call('echoSample',params));
    for(const mode of ['replace','delay','cross','black'])for(const cut of ['both','in','out']){
      const v=MW.Rules.echoAlpha({alphaMode:mode,cut,formula,frames:dur},frame,26);
      assert.ok(Math.abs(v-call('echoAlpha',{mode,cut,formula,total:26,dur,frame}))<1e-12);
    }
  }
  transitionCases.push({op:'echoSample',formula,frame:1,dur:3},{op:'echoAlpha',mode:'cross',formula,total:9,dur:3,frame:1});
}
assert.equal(MW.Rules.echoAlpha({method:'delay_static',frames:5},4,10),0);
assert.equal(MW.Rules.echoAlpha({method:'cross_pass',formula:'linear',frames:5},2,11),.5);
assert.equal(MW.Rules.echoSample('unknown',0,1,5,2),.5);
console.log('PASS Echo 7 curves, random frame, cut, alpha and single-frame edges');
let parity=0;if(process.env.MW_RULES_URL){for(const request of [...transitionCases,geometry,{op:'catalog'},{op:'decode',line:call('encode',{doc})},{op:'pose',layer:doc.layers[0],t:9.5},{op:'sampleLayers',layers:doc.layers,t:9.5},{op:'retime',doc,n:40},{op:'textStyle',type:'StrokeText',args:{edge_width:3}},{op:'richText',text:'[b]同一解析[/b]'}]){const response=await fetch(process.env.MW_RULES_URL+'/api/rules',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});const native=await response.json();assert.equal(response.ok,true);assert.deepEqual(native.value,JSON.parse(JSON.stringify(call(request.op,request))));parity++;}}
console.log('PASS Rust source revision, text appearance, rich tags, compatibility, validation and native/WASM parity',parity);
