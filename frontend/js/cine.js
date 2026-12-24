/* 晴窗 · 光影卷。图层预设只依赖相对帧，不依赖墙钟、网络、外部插件或特定项目素材。
   画布、预设试样、分镜和剧本回放共用这些函数；拖回同一帧时噪声与粒子保持原位。 */
(function (MW) {
  'use strict';
  const {clamp}=MW, tau=Math.PI*2;
  const groups=[{id:'cineLight',name:'光影与空气'},{id:'cineCut',name:'分镜与瞬间'},{id:'cineType',name:'文字演出'}];
  // id，中文名，已经过秒换算的长度，主色，说明，文字示例。
  const rows=[
    ['sill','窗格流光',4.8,'#ffdb98','窗棂的影子随时间平移。适合午后、列车经过。'],
    ['rain','雨窗散景',4.4,'#b2deff','玻璃上的水迹与远处失焦灯光分层滑落。'],
    ['dust','逆光浮游',4.2,'#ffe194','三层景深将细尘和光斑托起来，适合安静的停顿。'],
    ['water','水面倒映',3.8,'#90daff','倒映下方图层，碎波向外推进；移动中心改变水线。'],
    ['ashes','灰烬逆流',3.6,'#ff9062','由暗到亮的碎屑反向升起，像倒放的时间。'],
    ['plume','绯羽折光',3.4,'#ff474e','棱晶划过暗场，拖动中心或缩放以改变特写位置。'],
    ['slit','视线特写',1.8,'#ffdeab','上下遮片合拢，中央窄带放大，最后放回原景。'],
    ['duel','双面对切',1.6,'#fff2c4','斜向分割左右两人，带轻微反向推近。'],
    ['after','逆向残影',1.1,'#6ce2ff','压出四道渐淡的拖影，作用对象也可以只选一个角色。'],
    ['fracture','镜面碎裂',1.25,'#b9d7ff','从一点裂开，碎片错位折射下方画面。'],
    ['rush','掠影甩镜',.72,'#ffefbf','水平拖曳下方画面，配合短促的换景。'],
    ['pulse','双环共振',1.15,'#a58aff','错速旋转的刻度环，带两次能量起伏。'],
    ['negative','反相顿挫',.54,'#ffa776','一次短促的负片高光，接偏色残像；强度可调到零。'],
    ['spacing','字距呼吸',3,'#fff1d7','慢慢拉开字距，适合一句没说完的话。','等下一班车。'],
    ['stamp','重音落字',1.2,'#ffdd9d','逐个敲入，最后一个字多停一拍。','差一点'],
    ['vertical','竖排旁白',3.5,'#fff3da','从右至左的竖排题签，输入 ^ 手动换列。','灯光熄灭前^别松手'],
    ['scatter','墨字散去',2.8,'#d9e6ff','字从右端逐一散成微光，适合消失的留言。','最后一班，已经开走了。'],
    ['counter','翻牌读数',2.3,'#93ecff','时间、编号或骰点从乱序逐位锁定，非数字原样保留。','剩余  11:59:58'],
    ['signal','双声错字',2.7,'#a8e6ff','两层字短暂分离再重合，像隔着玻璃的声音。','你听得见吗？']
  ];
  const number=(key,name,value,min,max,step)=>({key,name,default:value,min,max,step,type:'number'});
  const effects=rows.map(([kind,name,seconds,color,doc,sample],i)=>{
    const params=sample?[number('size','字号',kind==='stamp'?154:76,12,440,1),number('space','间距',kind==='stamp'?19:7,-12,80,1)]:[number('amount','强度',kind==='negative'?.68:.85,0,1,.01)];
    params.push({key:'color',name:'主色',type:'color',default:color});
    if(!sample)params.push(number('detail','纹理密度',1,.25,2,.05));
    return {id:'cine.'+kind,kind,name,doc,sample,tag:'cine',group:groups[sample?2:i<6?0:1].id,macroParams:[],params,seconds,defaultDur:Math.round(seconds*30)};
  });
  if(MW.Optics){groups.push(...MW.Optics.groups);effects.push(...MW.Optics.effects);}
  // 可叠加的局部调色。检查器和渲染器共享单位、范围、默认值及转换规则。
  const adjustments = new Map();
  groups.push({id:'adjust',name:'调色与光效'});
  for (const [kind,name,unit,value,min,max,step,filter] of [
    ['hue','色相','°',0,-180,180,1,v=>`hue-rotate(${v}deg)`],
    ['saturation','饱和度','%',100,0,400,1,v=>`saturate(${v}%)`],
    ['exposure','曝光','EV',0,-4,4,.1,v=>`brightness(${2**v})`],
    ['blur','模糊','px',0,0,80,.5,v=>`blur(${v}px)`],
    ['glow','发光','px',0,0,100,1,v=>v?`drop-shadow(0 0 ${v}px rgba(255,240,190,.85))`:'none']
  ]) {
    const id='color.'+kind, param=number('value',name+' '+unit,value,min,max,step);
    const def={id,kind,name,unit,tag:'color',group:'adjust',macroParams:[],params:[param],doc:`${name} · ${min} 至 ${max} ${unit}，可独立打点`};
    effects.push(def);
    adjustments.set(id,{...def,filter:raw=>filter(clamp(Number.isFinite(+raw)?+raw:value,min,max))});
  }
  const index=new Map(effects.map(e=>[e.id,e]));
  function extend(cat){
    const aeFirst=groups.filter(g=>g.id==='cineAe'),rest=groups.filter(g=>g.id!=='cineAe');
    return {...cat,groups:[...aeFirst,...rest,...cat.groups],effects:[...effects,...cat.effects]};
  }
  function seed(i){const v=Math.sin(i*197.17+11.6)*13758.5453;return v-Math.floor(v);}
  const unit=n=>clamp(n,0,1),smooth=n=>(n=unit(n),n*n*(3-2*n));
  const param=(v,def,lo,hi)=>Number.isFinite(+v)?clamp(+v,lo,hi):def;
  const tint=(v,fallback)=>/^#[a-f\d]{6}$/i.test(v)?v:fallback;
  function halo(g,x,y,r,col,a){
    const grad=g.createRadialGradient(x,y,0,x,y,r);grad.addColorStop(0,col);grad.addColorStop(.24,col+'aa');grad.addColorStop(1,col+'00');
    g.save();g.globalAlpha*=unit(a);g.fillStyle=grad;g.fillRect(x-r,y-r,2*r,2*r);g.restore();
  }
  function poly(g,xy,fill,stroke,width=1){g.beginPath();g.moveTo(...xy[0]);for(let i=1;i<xy.length;i++)g.lineTo(...xy[i]);g.closePath();if(fill){g.fillStyle=fill;g.fill();}if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.stroke();}}
  function streak(g,x,y,w,h,c){const a=g.createLinearGradient(x-w/2,0,x+w/2,0);a.addColorStop(0,c+'00');a.addColorStop(.5,c);a.addColorStop(1,c+'00');g.fillStyle=a;g.fillRect(x-w/2,y-h/2,w,h);}
  function feather(g,p,c,d){
    g.translate(Math.sin(p*tau)*94,90*Math.cos(p*5));g.rotate(.4+p*.32);const s=.82+.19*Math.sin(Math.PI*p);g.scale(s,s);
    halo(g,0,0,485,c,.29);const stem=y=>64*Math.sin((y+235)*.006)-28;
    for(let side of [-1,1])for(let i=0;i<15;i++){
      const y=264-37*i,a=(i+.5)/15,w=Math.sin(a*Math.PI)**.6*(side===-1?144:112),x=stem(y),tip=[x+side*w,y-86-30*seed(i*side)];
      const base=[x,y+14],mid=[x+side*w*.38,y-39],end=[stem(y-35),y-25];
      poly(g,[base,mid,tip],i%3===1?c+'af':c,c+'d9');poly(g,[tip,end,mid],side>0?'#660c33':'#ffb09a',c+'d0');
      if(Math.sin(i*1.35+p*7)>.65)poly(g,[base,mid,tip],'#fff8c3a0');
    }
    g.beginPath();g.moveTo(stem(340),340);for(let y=335;y>-292;y-=5)g.lineTo(stem(y),y);g.strokeStyle='#ffecc1';g.lineWidth=4;g.stroke();
    const y=235-480*p;halo(g,stem(y),y,86,'#fffdd7',.88);streak(g,stem(y),y,465,2,'#ffffff');
    for(let i=0;i<d*26;i++)halo(g,(seed(i)-.5)*570,((seed(i+7)+1-p*.51)%1-.5)*820,4+11*seed(i+1),c,.86);
  }
  function paint(g,src,l,k,p,elapsed){
    if(MW.Optics?.paint(g,src,l,k,p,elapsed))return;
    const f=index.get(l.fx);if(!f||f.sample)return;
    const P=l.p,c=tint(P.color,f.params[1].default),d=param(P.detail,1,.25,2),u=Math.sin(p*Math.PI),t=p*tau;
    const a=param(P.amount,.85,0,1);if(!a)return;
    g.save();g.translate(k.x,k.y);g.rotate(k.r*Math.PI/180);g.scale(k.s/100,k.s/100);
    const image=(x=0,y=0,z=1)=>g.drawImage(src,-960*z+x,-540*z+y,1920*z,1080*z);
    // 反射和分割以原图为输入，不在画布上反复采样上一帧。
    const kind=f.kind;g.globalAlpha=a;
    if(kind==='sill'){
      g.fillStyle='#0d193657';g.fillRect(-1700,-1200,3400,2400);g.transform(1,0,-.47,1,220*p,0);g.globalCompositeOperation='screen';
      const width=498/d;for(let j=-Math.ceil(4*d);j<=4*d;j++){
        const x=j*width-125,grad=g.createLinearGradient(x,0,x+width,0);for(const [at,opacity] of [[0,'00'],[.08,'49'],[.7,'22'],[.90,'38'],[.95,'00']])grad.addColorStop(at,c+opacity);
        g.fillStyle=grad;g.fillRect(x,-1170,width,1036);g.fillRect(x,-91,width,1130);
      }halo(g,-525+570*p,-440,1010,c,.48);
    }else if(['dust','rain','ashes'].includes(kind)){
      const rain=kind==='rain',ash=kind==='ashes';g.globalCompositeOperation='screen';
      if(rain){for(let i=0;i<19;i++){const x=-1080+2150*seed(i*17)+84*p,y=seed(i*13)*800-420,r=24+92*seed(i+25);halo(g,x,y,r,i%4?c:'#ffbe79',.33);g.lineWidth=2;g.strokeStyle=c+'38';g.beginPath();g.arc(x,y,r*.55,0,tau);g.stroke();}}
      for(let i=0;i<d*(rain?122:82);i++){
        const dep=.2+seed(i+256),rise=(rain?1.45:-.63)*dep*p,phase=(seed(i+1)+rise+2)%1;
        let x=seed(2*i+31)*2240-1120+Math.sin(i+t)*35*dep,y=phase*1320-660;
        g.globalAlpha=a*(.34+.66*Math.sin(Math.PI*phase))*dep*.68;
        if(rain){g.beginPath();g.moveTo(x,y);g.lineTo(x+4*dep,y+108*dep);g.lineWidth=2*dep;g.strokeStyle=c+'66';g.stroke();halo(g,x+4*dep,y+108*dep,6*dep,c,.9);}
        else if(ash){g.save();g.translate(x,y);g.rotate(i+p*5);halo(g,0,0,24*dep,c,.6);g.fillStyle=i%3?c:'#ffedb9';g.fillRect(-4,-3,9*dep,15*dep);g.restore();}
        else halo(g,x,y,2+dep**4*21,c,.75+.24*Math.sin(t+i));
      }
    }else if(kind==='plume')feather(g,p,c,d);
    else if(kind==='water'){
      const step=Math.ceil(9/d);for(let y=0;y<600;y+=step){const off=Math.sin(y*.19-t*2)*15+Math.sin(y*.053+t)*10;
        g.drawImage(src,0,Math.max(0,535-y*.82)*src.height/1080,src.width,step*src.height/1080,-990+off,y,1980,step);if(y%3===0)streak(g,350*Math.sin(.11*y+t),y,800,1.6,c);
      }const grad=g.createLinearGradient(0,0,0,560);grad.addColorStop(0,c+'44');grad.addColorStop(1,'#0a1534ef');g.fillStyle=grad;g.fillRect(-960,0,1920,580);streak(g,0,0,1920,3,c);
    }else if(kind==='slit'){
      const m=smooth(Math.min(p/.25,(1-p)/.25)),h=620-(620-(88+d*30))*m;
      g.fillStyle='#080b18';g.fillRect(-1850,-1580,3700,3160);g.save();g.beginPath();g.rect(-1600,-h,3200,2*h);g.clip();image((p-.5)*130,45*m,1.31+m*.34);g.restore();
      streak(g,360-620*p,-h,1920,3,c);streak(g,-360+620*p,h,1920,3,c);
    }else if(kind==='duel'){
      const pos=(p-.5)*148,bias=193*d;for(const dir of [-1,1]){g.save();g.beginPath();g.moveTo(pos+bias,-620);g.lineTo(pos-bias,620);g.lineTo(1300*dir,620);g.lineTo(1300*dir,-620);g.closePath();g.clip();image(dir*(-154+150*u),118*dir*(.5-p)+87,1.30+.14*u);g.fillStyle=dir===1?c+'1e':'#15236734';g.fillRect(-1000,-571,2000,1142);g.restore();}
      g.translate(pos,0);g.rotate(Math.atan(bias/620));g.fillStyle='#0d1631';g.fillRect(-11,-900,22,1800);g.fillStyle=c;g.fillRect(-3,-900,6,1800);halo(g,0,500-1000*p,223,c,.7);
    }else if(kind==='after'||kind==='rush'){
      const rush=kind==='rush',N=rush?9:4;
      for(let j=N;j>0;j--){g.globalAlpha=a*u*(1-j/(N+1))*(rush?.48:.58);image(j*(rush?78:-49)*u*d,j*3,1+j*.012*u);}
      if(rush)for(let i=1;i<=28*d;i++){g.globalAlpha=a*u*seed(i)*.75;streak(g,((seed(i)+p*1.9)%1)*3100-1550,seed(i+45)*1130-565,510*seed(i+19)+95,2+i%4,c);}
    }else if(kind==='fracture'){
      const n=Math.ceil(13*d),progress=smooth(p*3.8);g.globalAlpha=a*unit((1-p)*3);
      for(let j=0;j<n;j++){
        const a0=(j+.45*seed(j))*tau/n,a1=(j+1+.45*seed((j+1)%n))*tau/n,r=1720*progress;
        const pt=(x,w)=>[Math.cos(x)*w,Math.sin(x)*w],corner=[0,0],kink=pt(a0+.05,r*(.21+.11*seed(j)));
        g.save();poly(g,[corner,kink,pt(a0,r),pt(a1,r)],null,c+'ac',1.8);g.clip();g.globalAlpha*=.8;
        image(Math.cos(a0)*p*97,Math.sin(a0)*p*87,1+seed(j+6)*.14*progress);g.fillStyle=c+(j%2?'26':'09');g.fillRect(-1360,-850,2720,1700);g.restore();
      }halo(g,0,0,312,c,.73*(1-p));
    }else if(kind==='pulse'){
      const w=(.55+.45*Math.sin(t*2))*(1-p*.65);g.globalCompositeOperation='screen';halo(g,0,0,440,c,.50*w);
      for(let j=0;j<3;j++){
        g.save();g.rotate((j%2===0?1:-1)*p*2.2+j*.8);const r=126+72*j+123*p+68*w;g.strokeStyle=c;g.lineWidth=j+2;
        g.beginPath();g.arc(0,0,r,0,tau*.86);g.stroke();const n=Math.ceil(d*64);for(let i=0;i<n;i++){g.fillStyle=i%4===0?'#fff':c;g.fillRect(r+6,-1,i%4?6:22,2);g.rotate(tau/n);}g.restore();
      }streak(g,0,0,1210,4,c);
    }else if(kind==='negative'){
      g.globalAlpha=a*(1-p)**2;g.filter=`invert(1) contrast(${1+d*1.2}) grayscale(.78)`;image(62*p,0,1.09);g.filter='none';
      g.globalAlpha=a*u*.38;g.fillStyle=c;g.fillRect(-990,-555,1980,1110);
    }
    g.restore();
  }
  function typography(g,l,p){
    const f=index.get(l.fx);if(!f?.sample)return null;
    const P=l.p,kind=f.kind,c=tint(P.color,f.params[2].default),size=param(P.size,76,12,440),gap=param(P.space,7,-12,80);
    const lines=Array.from(String(l.src)).slice(0,400).join('').split(/[\n^]/).slice(0,10).map(s=>Array.from(s));
    const vertical=kind==='vertical',mono=kind==='counter',stamp=kind==='stamp',fade=unit((1-p)*6.5);
    g.save();g.font=`${stamp?900:600} ${size}px ${mono?'Consolas,monospace':stamp?'"Microsoft YaHei UI",sans-serif':'"STKaiti","KaiTi","SimSun",serif'}`;
    g.textAlign='center';g.textBaseline='middle';g.lineJoin='round';g.lineWidth=Math.max(2,size*.055);g.strokeStyle='#061435c2';g.shadowColor='#030717a0';g.shadowBlur=size*.09;
    const space=gap+(kind==='spacing'?.42*size*smooth(p):0),hl=size*1.34;let w=0,h=hl*lines.length;
    for(const [row,chars] of lines.entries()){
      const widths=chars.map(ch=>vertical?size:Math.max(size*.23,g.measureText(ch).width)),width=widths.reduce((a,b)=>a+b,0)+(widths.length-1)*space;
      w=Math.max(w,width);const y=(row-(lines.length-1)/2)*hl;
      if(mono){g.save();g.globalAlpha=fade*smooth(p*6)*.88;g.fillStyle='#07152d';g.fillRect(-width/2-39,y-size*.59,width+78,size*1.23);streak(g,0,y+size*.64,width+70,2,c);g.restore();}
      let u=-width/2;
      for(const [i,letter] of chars.entries()){
        const x=u+widths[i]/2;u+=widths[i]+space;
        const phase=(i+row*chars.length)/Math.max(1,chars.length*lines.length),start=(stamp?.37:.23)*phase;
        const k=smooth((p-start)/(stamp?.077:.14)),lost=kind==='scatter'?smooth((p-.47-.32*(1-phase))/.23):0;
        if(!k||lost===1)continue;
        const ch=mono&&/[0-9]/.test(letter)&&p<.28+phase*.41?String(Math.floor(seed(i+Math.floor(p*33))*10)):letter;
        g.save();g.translate(vertical?-y:x,vertical?x:y);g.globalAlpha=k*fade*(1-lost);
        if(stamp){const z=1+(1-k)*1.7;g.scale(z,z);g.rotate(.04*Math.sin(i*2));}
        else if(kind==='signal'){
          const dx=31*(1-k)+Math.sin(p*40+i)*Math.pow(Math.sin(Math.PI*p),6)*12;
          g.fillStyle='#fe7992';g.fillText(ch,-dx,0);g.fillStyle='#69f8ff';g.fillText(ch,dx,1);
        }else if(lost){g.translate(42*lost,-85*lost);g.rotate(lost*(seed(i)-.4));for(let j=0;j<7;j++)halo(g,(seed(i+j*30)-.5)*170*lost,-seed(j+i)*114*lost,7,c,.9);}
        else g.translate(0,size*.18*(1-k));
        g.fillStyle=c;g.strokeText(ch,0,0);g.fillText(ch,0,0);g.restore();
      }
    }
    g.restore();return vertical?{w:h,h:w}:{w,h};
  }
  // 小样不播放媒体；鼠标和键盘都能预演，不滚动到眼前就不开动画。
  let demo,raf=0,active;
  function preview(canvas,p){
    if(!demo){demo=document.createElement('canvas');demo.width=256;demo.height=144;const a=demo.getContext('2d');
      const v=a.createLinearGradient(0,0,256,144);v.addColorStop(0,'#172248');v.addColorStop(.67,'#636bb9');v.addColorStop(1,'#f9aa86');a.fillStyle=v;a.fillRect(0,0,256,144);
      a.fillStyle='#ffe7b8';a.beginPath();a.arc(177,58,29,0,tau);a.fill();
      poly(a,[[0,91],[49,55],[114,97],[144,86],[176,99],[256,66],[256,144],[0,144]],'#324269');
      poly(a,[[0,70],[68,122],[95,116],[142,130],[256,89],[256,144],[0,144]],'#111a36');
      for(let i=0;i<28;i++){a.fillStyle=seed(i)<.5?'#859ee9':'#ffdea1';a.fillRect(i*11,136-32*seed(i+180),4,2);}
    }
    const f=index.get(canvas.dataset.cine);if(!f)return;
    const l={fx:f.id,src:f.sample,p:Object.fromEntries(f.params.map(v=>[v.key,v.default]))};
    const g=canvas.getContext('2d');g.setTransform(1,0,0,1,0,0);g.drawImage(demo,0,0);g.scale(256/1920,144/1080);
    if(f.sample){g.fillStyle='#020a245e';g.fillRect(0,0,1920,1080);g.translate(960,540);l.p.size=f.kind==='vertical'?160:f.kind==='stamp'?265:137;typography(g,l,p);}
    else paint(g,demo,l,{x:960,y:540,s:f.kind==='plume'?1.35*100:100,r:0},p);
  }
  function stop(){cancelAnimationFrame(raf);if(active?.isConnected)preview(active,.35);active=null;}
  function swatches(root){stop();for(const c of root.querySelectorAll('[data-cine]')){
    preview(c,.35);const button=c.closest('button');
    const play=()=>{stop();if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;active=c;const at=performance.now();let last=0;
      function tick(now){if(!c.isConnected||!c.getClientRects().length||c!==active)return;if(now-last>48){preview(c,((now-at)/1800)%1);last=now;}raf=requestAnimationFrame(tick);}
      raf=requestAnimationFrame(tick);
    };
    button.onpointerenter=play;button.onpointerleave=stop;button.onfocus=play;button.onblur=stop;
  }}
  MW.Cine={effects,adjustments,extend,paint,typography,swatches,stop};
})(window.MW);
