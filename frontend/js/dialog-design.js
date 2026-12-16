/* 对话框设计器。剧本只带经过校验的中文数值与枚举，不执行样式字符串或用户代码。 */
(function(MW){
  'use strict';
  const {S,clamp,esc,Dialogs:D,Atelier:H}=MW;
  const tag=/^\s*#\s*mw-dialog:\s*(\{.*\})\s*$/i;
  const fonts={黑体:'"Microsoft YaHei UI","PingFang SC",sans-serif',宋体:'"Source Han Serif SC",SimSun,serif',楷体:'KaiTi,"STKaiti",serif',等宽:'Consolas,"Microsoft YaHei",monospace'};
  const base={字体:'黑体',字号:43,字重:500,文字:'#f8f8ff',行距:1.45,字距:1,阴影:4,对齐:'左对齐',逐字间隔:30,渐显:65,等待符号:true,等待延时:300,
    显示名字:true,名字字体:'黑体',名字大小:39,名字字重:700,名字颜色:'#ffd58e',名字对齐:'左对齐',名字下划线:true,
    底色:'#10182f',渐变色:'#25294b',透明度:88,渐变:'水平',圆角:24,边框:1,边框颜色:'#8d99b9',
    宽度:87,高度:262,离底:48,左右内距:60,上下内距:33,横向位置:50};
  const themes={
    '晴窗·蓝笺':{},'银幕留白':{宽度:100,高度:338,离底:0,底色:'#090e18',渐变色:'#030509',渐变:'底部淡入',透明度:96,圆角:0,边框:0,左右内距:160,上下内距:58,名字下划线:false},
    '对称独白':{宽度:100,底色:'#071016',渐变色:'#071016',透明度:79,对齐:'居中',名字对齐:'居中',圆角:0,离底:0,边框:0,名字下划线:false,字体:'宋体',字重:600},
    '旧日手札':{字体:'楷体',字号:48,名字字体:'宋体',名字颜色:'#8d4e2d',底色:'#efe0b9',渐变色:'#fff7df',文字:'#3c3023',透明度:94,阴影:0,圆角:8,边框颜色:'#bc955d',边框:3},
    '薄荷信封':{底色:'#f5fcff',渐变色:'#e0f2e8',文字:'#15453d',名字颜色:'#157467',透明度:93,圆角:40,阴影:0,边框颜色:'#c8efde'},
    '夜间电台':{字体:'等宽',名字颜色:'#62f9c8',名字大小:36,字号:39,渐变:'纯色',底色:'#0a1e27',边框颜色:'#49cbca',边框:2,圆角:2,透明度:92},
    '落樱':{文字:'#fff3f0',名字颜色:'#ffcabf',底色:'#472532',渐变色:'#253049',透明度:87,圆角:42,名字下划线:false,字体:'楷体',字号:48}
  };
  const range={字号:[18,100],字重:[300,900,100],行距:[1,2.5,.05],字距:[-2,12],阴影:[0,18],逐字间隔:[0,180,5],渐显:[0,500,5],等待延时:[0,2500,50],名字大小:[17,84],名字字重:[300,900,100],透明度:[0,100],圆角:[0,100],边框:[0,10],宽度:[34,100],高度:[110,680],离底:[0,820],左右内距:[0,190],上下内距:[0,100],横向位置:[0,100]};
  const align=['左对齐','居中','右对齐'],options={字体:Object.keys(fonts),名字字体:Object.keys(fonts),对齐:align,名字对齐:align,渐变:['水平','纯色','底部淡入','垂直']};
  const tabs={正文:Object.keys(base).slice(0,12),角色名:Object.keys(base).slice(12,19),背景:Object.keys(base).slice(19,26),布局:Object.keys(base).slice(26),参数:[]};
  function normalized(x,validate=false){
    if(!x||Array.isArray(x)||typeof x!=='object')throw Error('请填写一个参数对象');const out={};
    if(validate){const unknown=Object.keys(x).find(k=>!Object.hasOwn(base,k));if(unknown)throw Error('不支持的字段：'+unknown);}
    for(const [k,v] of Object.entries(base)){
      const value=x[k]??v;let valid=true;
      if(range[k]){const [low,high]=range[k];valid=Number.isFinite(value)&&value>=low&&value<=high;}
      else if(options[k])valid=options[k].includes(value);
      else if(typeof v==='boolean')valid=typeof value==='boolean';
      else valid=typeof value==='string'&&/^#[\da-f]{6}$/i.test(value);
      if(!valid&&validate)throw Error('请检查「'+k+'」的值');out[k]=valid?value:v;
    }
    return out;
  }
  let last,style=null;
  function current(){
    const s=S.doc?.rgl;if(last===s)return style;last=s;style=null;
    if(!s||!s.toLowerCase().includes('mw-dialog:'))return null;
    for(const row of s.split('\n')){const m=row.match(tag);if(!m||m[1].length>8192)continue;try{style=normalized(JSON.parse(m[1]));}catch{}}
    return style;
  }
  const point=(align,x,w,len)=>x+(align==='居中'?.5:align==='右对齐'?1:0)*(w-len);
  function paint(g,theme,dialog,elapsed=Infinity){
    if(!dialog||!theme)return;
    const s=theme,w=19.2*s.宽度,x=(1920-w)*s.横向位置/100,h=s.高度,y=Math.max(0,1080-h-s.离底),outerW=w-2*s.左右内距,area=Math.max(90,outerW),left=x+(w-area)/2;
    const {name:who,text}=MW.dialogueText(dialog),showName=who&&s.显示名字;
    g.save();g.beginPath();g.roundRect(x,y,w,h,s.圆角);g.save();g.globalAlpha=s.透明度/100;
    if(s.渐变==='纯色')g.fillStyle=s.底色;
    else {const v=s.渐变!=='水平',grad=g.createLinearGradient(x,y,v?x:x+w,v?y+h:y);grad.addColorStop(0,s.渐变==='底部淡入'?s.底色+'00':s.底色);if(s.渐变==='底部淡入')grad.addColorStop(.4,s.底色+'d2');grad.addColorStop(1,s.渐变色);g.fillStyle=grad;}
    g.fill();g.restore();if(s.边框){g.strokeStyle=s.边框颜色;g.lineWidth=s.边框;g.stroke();}g.clip();
    g.textBaseline='top';g.textAlign='left';if(s.阴影){g.shadowColor='#0009';g.shadowBlur=s.阴影;g.shadowOffsetY=Math.min(5,s.阴影/2);}
    const pad=Math.min(s.上下内距,h*.16), nameSize=Math.min(s.名字大小,h*.3);let top=y+pad;
    if(showName){g.font=`${s.名字字重} ${nameSize}px ${fonts[s.名字字体]}`;g.fillStyle=s.名字颜色;const n=Math.min(area,g.measureText(who).width),nx=point(s.名字对齐,left,area,n);g.fillText(who,nx,top,area);if(s.名字下划线)g.fillRect(nx,top+nameSize+6,n,3);top+=nameSize+Math.min(25,h*.13);}
    // 字宽只测一次。缩放时重新分行，保留逐字显现的原始顺序和等待符号的空间。
    const cells=[];let count=0;
    for(const span of MW.parseRich(text)){
      const size=clamp(+span.fs||s.字号,12,115),font=`${span.italic?'italic ':''}${span.bold?700:s.字重} ${size}px ${fonts[s.字体]}`;g.font=font;
      for(const c of span.text){
        if(c==='\n'){cells.push(null);continue;}
        cells.push({c,width:g.measureText(c).width+s.字距,span,font,size});count++;
      }
    }
    const usable=area-(s.等待符号?Math.max(0,68-(w-area)/2):0), available=Math.max(8,y+h-top-pad);
    function wrap(scale){
      const lines=[],block=[];let row={cells:[],width:0},height=0;
      function newline(){
        const h=Math.max(s.字号,...row.cells.map(c=>c.size))*Math.max(1.28,s.行距);
        lines.push(row);block.push(h);height+=h;row={cells:[],width:0};
      }
      for(const cell of cells){
        if(!cell){newline();continue;}
        if(row.cells.length&&(row.width+cell.width)*scale>usable){
          const last=row.cells.at(-1);
          if(row.cells.length>1&&(/[，。！？、：；）》】」』…,.!?]/.test(cell.c)||/[（《【「『]/.test(last.c))&&(last.width+cell.width)*scale<=usable){
            row.cells.pop();row.width-=last.width;newline();row.cells.push(last);row.width=last.width;
          }else newline();
        }
        row.cells.push(cell);row.width+=cell.width;
      }
      if(row.cells.length)newline();return {lines,block,scale,fit:height*scale<=available};
    }
    let layout=wrap(1);
    if(!layout.fit){let lo=0,hi=1;for(let i=0;i<12;i++){const attempt=wrap((lo+hi)/2);if(attempt.fit){lo=attempt.scale;layout=attempt;}else hi=attempt.scale;}
      if(!layout.fit)layout=wrap(available/layout.block.reduce((a,b)=>a+b,0));}
    const {lines,block,scale}=layout;let index=0;
    g.save();g.translate(left,top);g.scale(scale,scale);let yy=0;
    reveal: for(const [i,line] of lines.entries()){
      let xx=point(s.对齐,0,usable/scale,line.width);
      for(const cell of line.cells){const age=elapsed-index++*s.逐字间隔;if(age<0)break reveal;
        g.globalAlpha=s.渐显?clamp(age/s.渐显,0,1):1;g.font=cell.font;
        if(cell.span.bg){g.fillStyle=cell.span.bg;g.fillRect(xx,yy,cell.width,cell.size+5);}g.fillStyle=cell.span.fg||s.文字;g.fillText(cell.c,xx,yy);
        if(cell.span.underline)g.fillRect(xx,yy+cell.size,cell.width,2);if(cell.span.strike)g.fillRect(xx,yy+cell.size*.55,cell.width,2);xx+=cell.width;
      }
      yy+=block[i];
    }
    g.restore();if(s.等待符号&&elapsed>=count*s.逐字间隔+s.等待延时){g.fillStyle=s.名字颜色;g.beginPath();g.moveTo(x+w-55,y+h-40);g.lineTo(x+w-26,y+h-40);g.lineTo(x+w-40,y+h-24);g.fill();}g.restore();
  }
  function edit(){
    if(MW.AVG?.state.debug)return MW.toast('请先结束调试','warn');
    MW.pause();const original=S.doc,snapshot=original.rgl,projectStyle=current();let choice='正文',preset=projectStyle?'当前样式':'晴窗·蓝笺',draft={...(projectStyle||base)},frameId=0,valid=true;
    const selected=MW.segmentOfLine(S.selection.line),seg=selected?.dialogue?selected:S.tl.segments.find(x=>x.dialogue);
    const sample=seg?.dialogue||{speakers:[{name:'旁白'}],text:'风停了，窗外已泛起了第一缕晨光。'};
    const names=()=>[...Object.entries(themes),...(projectStyle?[['当前样式',projectStyle]]:[]),...saved.map((x,i)=>[x.name,x.style,i])];
    const old=H.pref('dialog.saved',[]),saved=Array.isArray(old)?old.filter(x=>x?.style&&typeof x.name==='string').slice(0,32):[];
    const field=k=>{
      const v=esc(draft[k]),unit=['逐字间隔','渐显','等待延时'].includes(k)?' (毫秒)':['宽度','透明度','横向位置'].includes(k)?' %':'';
      let ctrl='';if(options[k])ctrl=`<select data-dfield="${k}">${options[k].map(t=>`<option ${t===draft[k]?'selected':''}>${t}</option>`).join('')}</select>`;
      else if(range[k]){const [lo,hi,step=1]=range[k];ctrl=['range','number'].map(type=>`<input type="${type}" min="${lo}" max="${hi}" step="${step}" value="${v}" aria-label="${k}" data-dfield="${k}">`).join('');}
      else if(typeof draft[k]==='boolean')ctrl=`<input type="checkbox" data-dfield="${k}" ${draft[k]?'checked':''}>`;
      else ctrl=`<input type="color" value="${v}" data-dfield="${k}"><output>${v}</output>`;
      return `<label><span>${k+unit}</span>${ctrl}</label>`;
    };
    D.open({title:'对话框设计',size:'wide sw-dialog',sub:'只影响本工程的对白。确认之前，原有气泡和台词不会改变。',body:`<div class="sw-type"><nav></nav><div class="sw-type-edit"><header></header><section></section><small id="swTypeProblem" role="status"></small></div><aside><canvas width="1920" height="1080"></canvas><div><b>实时预览</b><button class="btn small" id="swRead">播放这句</button></div><textarea id="swTestText" aria-label="只用于预览的对白" rows="3">${esc(sample.text)}</textarea><small>只改预览文字，不改原句。字体由本机提供。</small></aside></div>`,footer:`<button class="btn ghost" id="swUseOrigin">恢复工程原有气泡</button><input class="input" id="swStyleName" aria-label="样式名称" placeholder="新样式名称" maxlength="32"><button class="btn" id="swStyleSave">另存样式</button><div class="right"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="swTypeApply">应用到本工程</button></div>`,onClose(){cancelAnimationFrame(frameId);},mount(box){
      const q=s=>box.querySelector(s),canvas=q('canvas'),g=canvas.getContext('2d'),back=document.createElement('canvas');back.width=1920;back.height=1080;
      MW.Stage.proof(back,S.doc,S.tl,seg?Math.max(seg.start,(seg.stmtEnd??seg.end)-1):S.time,true);
      function draw(ms=Infinity){g.drawImage(back,0,0);paint(g,draft,{...sample,text:q('#swTestText').value},ms);}
      function preview(){cancelAnimationFrame(frameId);draw();}
      function menu(){
        const nav=q('nav');nav.innerHTML=names().map(([name,p,i],n)=>`<div><button data-theme-index="${n}" class="${name===preset?'on':''}"><canvas width="360" height="124"></canvas>${esc(name)}</button>${i!=null?`<button title="移除本机样式" data-dremove="${i}">×</button>`:''}</div>`).join('');
        for(const b of nav.querySelectorAll('[data-theme-index]')){
          const [name,p]=names()[+b.dataset.themeIndex],v=normalized({...base,...p}),c=b.querySelector('canvas'),ctx=c.getContext('2d');
          ctx.drawImage(back,0,0,360,202);ctx.save();ctx.scale(360/1920,360/1920);ctx.translate(0,-419);paint(ctx,{...v,离底:28,高度:376,字号:65,名字大小:59,上下内距:65},{text:'此刻，风也停了。',speakers:[{name:'小晴'}]});ctx.restore();
          b.onclick=()=>{draft=v;preset=name;menu();fields();preview();};
        }
        for(const b of nav.querySelectorAll('[data-dremove]'))b.onclick=async()=>{const n=+b.dataset.dremove;if(!await MW.native.confirm('删除本机样式「'+saved[n].name+'」？已应用的工程不受影响。','删除样式'))return;saved.splice(n,1);H.save('dialog.saved',saved);menu();};
      }
      function check(message=''){valid=!message;q('#swTypeProblem').textContent=message;q('#swTypeApply').disabled=q('#swStyleSave').disabled=!valid;}
      function fields(){check();q('header').innerHTML=Object.keys(tabs).map(k=>`<button class="${choice===k?'on':''}">${k}</button>`).join('');
        q('section').innerHTML=choice==='参数'?`<p>原始 JSON · 只接受下列字段</p><textarea id="swRawStyle" rows="15">${esc(JSON.stringify(draft,null,2))}</textarea>`:tabs[choice].map(field).join('');
        for(const b of q('header').querySelectorAll('button'))b.onclick=()=>{choice=b.textContent;fields();};
      }
      q('section').oninput=e=>{
        const el=e.target,k=el.dataset.dfield;
        if(k){const v=el.type==='checkbox'?el.checked:range[k]?clamp(Number(el.value),range[k][0],range[k][1]):el.value;draft[k]=v;
          for(const ctrl of el.parentElement.querySelectorAll('[data-dfield],output'))if(ctrl!==el)ctrl.value=v;
        }else if(el.id==='swRawStyle'){try{draft=normalized(JSON.parse(el.value),true);check();}catch(err){return check(err.message);}}
        preview();
      };
      q('#swTestText').oninput=preview;
      q('#swRead').onclick=()=>{cancelAnimationFrame(frameId);const start=performance.now(),end=clamp(q('#swTestText').value.length*draft.逐字间隔+draft.渐显+draft.等待延时+200,800,30000);function tick(t){if(!canvas.isConnected)return;draw(t-start);if(t-start<end)frameId=requestAnimationFrame(tick);else draw();}frameId=requestAnimationFrame(tick);};
      function commit(use){
        if(S.doc!==original||original.rgl!==snapshot)return MW.toast('剧本已变化，请重新打开设计器','warn');if(use&&!valid)return;
        const json=use?'# mw-dialog:'+JSON.stringify(normalized(draft)):'';D.close();
        MW.mutateScript(lines=>{let i=lines.findIndex(x=>tag.test(x));if(i<0){if(json)lines.push(json);}else{lines[i]=json;for(i++;i<lines.length;i++)if(tag.test(lines[i]))lines[i]='';}return lines;},use?'应用对话框样式':'恢复工程原气泡').then(()=>{MW.Stage.invalidate();MW.toast(use?'对话框已应用到本工程':'已恢复角色表自带气泡');});
      }
      q('#swStyleSave').onclick=()=>{if(!valid||saved.length>=32)return MW.toast('请检查参数，或先移除一个旧样式','warn');const input=q('#swStyleName'),name=input.value.trim().slice(0,32);if(!name){input.focus();return MW.toast('请在下方填写样式名称','warn');}if(names().some(x=>x[0]===name))return MW.toast('这个名字已使用','warn');saved.push({name,style:normalized(draft)});H.save('dialog.saved',saved);input.value='';preset=name;menu();q('nav').lastElementChild.scrollIntoView({block:'nearest'});};
      q('#swUseOrigin').onclick=()=>commit(false);q('#swTypeApply').onclick=()=>commit(true);menu();fields();preview();
    }});
  }
  MW.DialogDesign={edit,current,paint,normalized};
  document.addEventListener('click',e=>{if(e.target.closest('[data-sw-dialog]'))edit();});
})(window.MW);
