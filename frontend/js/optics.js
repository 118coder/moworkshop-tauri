/* 镜头与后期：所有图案由相对时间和固定种子产生，校样/倒拖/回放使用同一个入口。 */
(function(MW){
  'use strict';
  const {clamp}=MW, W=1920,H=1080,pi=Math.PI,tau=pi*2;
  const num=(key,name,value,min=0,max=1,step=.01)=>({key,name,default:value,min,max,step,type:'number'});
  const menu=(key,name,items,value=items[0])=>({key,name,default:value,type:'select',options:items.map(v=>({value:v,label:v}))});
  const color=value=>({key:'color',name:'颜色',default:value,type:'color'});
  const center=(x=.5,y=.5)=>[num('cx','中心 X',x,-1,2,.001),num('cy','中心 Y',y,-1,2,.001)];
  const amount=(v=.72,name='强度',min=0)=>num('amount',name,v,min), angle=v=>num('angle','方向 °',v,-180,180,1);
  const scale=(v,min=1,max=100,name='尺度')=>num('scale',name,v,min,max,.5);
  const speed=(v=1)=>num('speed','流速',v,-5,5,.05);
  const groups=[{id:'cineAe',name:'AE 常用特效'},{id:'cineLens',name:'动态镜头'},{id:'cineTone',name:'调色与材质'},{id:'cineAir',name:'光线与流体'}];
  const effects=[],defs=new Map();
  function add(group,kind,name,seconds,doc,...params){
    const def={id:'cine.'+kind,kind,name,doc,params,tag:'cine',optical:true,group:groups[group].id,seconds,defaultDur:Math.round(30*seconds),macroParams:[]};
    effects.push(def);defs.set(def.id,def);
  }
  // AE 常用特效（确定性 Canvas2D / 离屏缓冲渲染：预览、缩略图、离线出片同源）
  add(0,'gblur','高斯模糊',2.5,'AE Gaussian Blur：可调半径与水平/垂直方向模糊，做景深虚化与柔和过渡。',num('radius','半径 px',18,0,120,1),menu('axis','方向',['全部','仅水平','仅垂直']));
  add(0,'dropshadow','投影',3,'AE Drop Shadow：给立绘、气泡或文字添加方向性投影与柔化边缘。',color('#000000'),num('opacity','不透明度',.62,0,1,.01),angle(135),num('distance','距离 px',18,0,160,1),num('soft','柔化 px',24,0,120,1));
  add(0,'aeglow','辉光 · Glow',2.5,'AE Glow：提取高光溢出并叠加柔和发光，适合高光、魔法与回忆氛围。',num('threshold','阈值',.45,0,1,.01),num('radius','半径 px',32,0,120,1),num('intensity','强度',1.25,0,3,.05),color('#ffe7b0'));
  add(0,'chroma','RGB 色差',1.2,'AE Shift Channels / 色散分离：支持横向或径向红青分离，增强冲击感与故障感。',amount(.65),num('distance','偏移 px',16,0,80,1),angle(0),menu('mode','模式',['横向','径向']));
  add(0,'vignette','暗角',4,'AE CC Vignette：收拢画面视线，支持自定义圆度、半径、羽化与色调。',amount(.72),num('radius','半径',.52,.1,1.2,.01),num('feather','羽化',.55,.05,1,.01),num('roundness','圆度',1,.3,2,.01),color('#000000'),...center());
  add(0,'levels','色阶 · Levels',4,'AE Levels：精确调整黑场、白场与中间调伽马，快速拉通画面明暗层次。',num('black','黑场',.06,0,.9,.01),num('white','白场',.92,.1,1,.01),num('gamma','伽马',1.1,.2,3,.01),amount(1,'混合'));
  add(0,'tint','双色调 · Tint',3.5,'AE Tint：把暗部与亮部映射到两种颜色，一键制作回忆、警示或黑白效果。',color('#1d1330'),{key:'color2',name:'亮部色',default:'#ffd9a8',type:'color'},amount(.75,'混合'));
  add(0,'mosaic','马赛克',1.8,'AE Mosaic：把画面划分成清晰像素块，适合打码、复古或转场。',num('block','块大小 px',22,2,120,1),amount(1,'混合'));
  add(0,'linearwipe','线性擦除',1.5,'AE Linear Wipe：按任意角度擦除显示或隐藏画面，带可调羽化边缘。',num('progress','完成 %',42,0,100,1),angle(0),num('feather','羽化 px',60,0,400,2));
  add(0,'radialwipe','径向擦除',1.6,'AE Radial Wipe：顺时针或逆时针扇形揭幕/遮蔽，适合时钟与技能特效。',num('progress','完成 %',38,0,100,1),num('startAngle','起始角 °',0,-180,180,1),menu('dir','方向',['顺时针','逆时针']),num('feather','羽化',18,0,100,1),...center());
  add(0,'turbulence','湍流置换',2.8,'AE Turbulent Displace：基于确定性波纹的有机扭曲，适合回忆波动、梦境与灵异。',amount(.55),num('scale','大小',64,12,240,1),speed(1.1));
  add(0,'ramp','渐变叠加',4,'AE Gradient Ramp：线性或径向双色渐变，支持滤色/叠加/柔光/正片叠底。',menu('style','样式',['线性','径向']),color('#183b7a'),{key:'color2',name:'结束色',default:'#ff9a62',type:'color'},num('sx','起点 X',.1,0,1,.01),num('sy','起点 Y',.1,0,1,.01),num('ex','终点 X',.9,0,1,.01),num('ey','终点 Y',.9,0,1,.01),menu('blend','混合',['滤色','正常','叠加','柔光','正片叠底']),amount(.55,'不透明度'));
  add(1,'eyelid','睁眼闭眼',1.6,'仅场景 · 默认从闭眼到睁眼。在时间轴调节睁眼程度，可做眨眼和苏醒。',num('open','睁眼程度',.55),num('width','开口宽度',1.22,.3,3),num('curve','眼睑弧度',.7,.1,2),num('soft','边缘柔化',.11,0,.8),...center());
  add(1,'distort','镜头畸变',2.5,'正数鼓起，负数凹陷。可将扭曲中心移到角色脸侧。',amount(.75,'桶形 / 枕形',-1),...center());
  add(1,'radial','旋转径向模糊',1.3,'围绕指定中心旋转拖影，适合眩晕与失衡。',amount(.54),angle(22),...center());
  add(1,'directional','运动模糊',.85,'拖动方向盘控制速度拖尾，适合横移、滑落。',amount(.68),angle(15),num('distance','拖影距离',135,1,550,1));
  add(1,'zoomtrail','焦点缩放模糊',1.2,'围绕自定的消失点向内收缩或向外爆发。',amount(.58),num('zoom','推拉幅度',.36,-.75,1),...center());
  add(1,'impact','视觉冲击',.6,'色散、冲刺拖影与噪点同时爆发再收束。',amount(.95),num('split','色差像素',15,-40,40,1),...center());
  add(1,'tremor','衰减震动',1.25,'设置振幅、频率、轴向和余震；片段长度决定持续时间。',num('amp','振幅像素',24,0,100,1),num('freq','每秒次数',12,1,40,.5),menu('axis','轴向',['全方向','仅水平','仅垂直']),menu('decay','衰减',['线性','急停','无衰减']));
  add(1,'streaks','漫画速度线',1.8,'放射或单向双层线束。设置消失点和中心留白，或限定为椭圆或矩形区域。',amount(),menu('mode','排列',['放射','单向']),angle(0),...center(),num('density','线条密度',135,12,400,1),num('randomness','随机度',.85),speed(),num('flicker','闪烁频率',8,0,30,.5),num('length','线段长度',450,20,1500,1),num('weight','粗细',4,.5,30,.5),num('variation','粗细变化',.8),num('tone','明暗',.85,-1,1),num('gap','中心留白',.27,0,1),menu('shape','覆盖',['全画面','椭圆','矩形']),num('gx','区域 X',.5,-1,2),num('gy','区域 Y',.5,-1,2),num('gw','区域宽度',.8,.01,3),num('gh','区域高度',.8,.01,3),num('soft','边缘柔化',.18,0,1));
  add(2,'grade','基础调色',4,'曝光按倍率调整；亮度可改变黑位。颜色预设可与手动参数叠加。',num('exposure','曝光',.22,-2,2),num('brightness','亮度',.025,-1,1),num('contrast','对比度',.1,-1,1),num('saturation','饱和度',1.1,0,2),num('warmth','色温',.17,-1,1),menu('tone','颜色预设',['原色','黑白','棕褐']),num('mix','预设混合',1));
  add(2,'lut','色表调色 · LUT',4,'选择 18 款内置色表，或导入自己的三维色表；色表随模板保存。',menu('look','颜色预设',[...MW.FilmColor.looks,'自定义'],'青橙电影'),amount(.88,'色表强度'));
  add(2,'sharpen','锐化与柔化',3,'正值加深局部细节，负值柔化线条。',amount(.61,'锐化 / 柔化',-1),scale(2,1,16,'细节半径'));
  add(2,'grain','感光颗粒',3,'按帧变化的独立胶片颗粒。',amount(.42),scale(3,1,15,'颗粒尺寸'),speed());
  add(2,'vhs','录像带干扰',2.5,'磁带跟踪抖动与彩边错位。',amount(),speed());
  add(2,'crt','显像管屏幕',3,'弯曲的屏幕、扫描线与滚动噪点。',amount(.8),speed());
  add(2,'halftone','半色调网点',2.6,'按明暗生成印刷网点。',amount(.92),scale(13,2,64,'网点尺寸'),angle(27));
  add(2,'dither','有序抖色',2.6,'用有限的色阶重排亮度，适合旧电子屏幕。',amount(1),num('levels','每通道色阶',4,2,32,1),scale(4,1,16,'像素尺寸'));
  add(2,'outline','线稿描边',2.5,'提取边缘，淡入白纸与黑色线条。',amount(.9),scale(2,1,15,'线条宽度'));
  add(3,'shafts','动态光束',4,'平行光、点光源或聚光灯。方向盘的指向就是光束方向；拖动取景图放置光源。',menu('source','光源类型',['平行光','点光源','聚光灯'],'聚光灯'),amount(.8),angle(57),...center(.32,.01),color('#ffe4a4'),speed(.72),num('gain','层次增益',.8,0,2),num('density','光束密度',29,3,110,1),num('spread','光束张角 °',54,3,170,1),num('soft','边缘柔化',.36),num('distance','照射距离',1.15,.05,4));
  add(3,'leak','胶片漏光',2.4,'从画面边缘渗入一缕暖光，方向可调。',amount(),angle(24),color('#ff6c28'),speed(.68));
  add(3,'flare','镜头光斑',2.7,'定位耀斑光源，联动横向光带与反射鬼影。',amount(.77),...center(.69,.26),color('#ffedbe'),scale(100,10,300,'光斑大小 %'));
  add(3,'heat','热浪折射',3.6,'用动态折射模仿远处热空气。',amount(.6),speed(1.25),scale(61,8,350,'波纹尺寸'));
  add(3,'ripple','水波涟漪',3,'以波源为中心向外扩散，负流速让水纹收拢。',amount(.71),num('freq','波纹频率',46,2,140,.5),speed(),...center());
  add(3,'fog','流动薄雾',4.6,'随风缓慢漂移的雾团，速度为零即静止。',amount(.5,'浓度'),speed(.55),scale(100,20,320,'雾团大小 %'),color('#d2e1f6'));
  add(3,'ink','泼墨',1.4,'程序绘制墨迹，支持集中墨点、全屏爆裂和横向扫溅。',menu('style','款式',['集中墨点','全屏爆裂','横向扫溅']),amount(.9),...center(),scale(100,10,300,'墨迹大小 %'),angle(0),color('#24102a'));
  add(3,'vapor','烟雾叠层',4.6,'分侧铺设烟团，调节明暗和漂移。',menu('side','分布',['左侧','右侧','全屏']),menu('style','质感',['暖白烟','薄白烟','深色烟']),amount(.77),num('light','明暗',0,-1,1),scale(100,10,300,'烟团大小 %'),speed(.6));
  const rand=n=>{const v=Math.sin(n*45.381+4.235)*11731.89;return v-Math.floor(v);};
  const unit=v=>clamp(v,0,1),wrap=v=>v-Math.floor(v);
  function glow(g,x,y,r,c,a){const q=g.createRadialGradient(x,y,0,x,y,r);q.addColorStop(0,c);q.addColorStop(.47,c+'77');q.addColorStop(1,c+'00');g.fillStyle=q;g.globalAlpha=unit(a);g.fillRect(x-r,y-r,2*r,2*r);}
  function eyelid(g,p){
    const u=p.open;if(u>=1)return;
    g.save();g.translate(p.cx*W,p.cy*H);g.fillStyle='#000';
    if(u<.001)g.fillRect(-2*W,-2*H,4*W,4*H);
    else{
      const z=1+Math.pow(u,6)*4,sx=960*p.width*z,sy=550*u*z;
      g.scale(sx,sy);const q=g.createRadialGradient(0,0,0,0,0,1);q.addColorStop(0,'#0000');q.addColorStop(1-p.soft,'#0000');q.addColorStop(1,'#000');g.fillStyle=q;
      // 分条渐变允许单独改变眼睑弧度；曲线两端封闭。
      if(Math.abs(p.curve-.5)<.001)g.fillRect(-2*W/sx,-2*H/sy,4*W/sx,4*H/sy);
      else{
        const width=12/sx;g.fillStyle='#000';g.fillRect(-2*W/sx,-2*H/sy,Math.max(0,2*W/sx-1),4*H/sy);g.fillRect(1,-2*H/sy,2*W/sx,4*H/sy);
        for(let x=Math.max(-1,-2*W/sx);x<Math.min(1,2*W/sx);x+=width){const h=Math.max(.001,1-(x+width*.5)**2)**p.curve;
          const v=g.createLinearGradient(0,-h,0,h);v.addColorStop(0,'#000');v.addColorStop(.5*p.soft,'#0000');v.addColorStop(1-.5*p.soft,'#0000');v.addColorStop(1,'#000');g.fillStyle=v;g.fillRect(x,-2*H/sy,width+1/sx,4*H/sy);
        }
      }
    }g.restore();
  }
  function shafts(g,p,t,x,y,rad){
    const c=p.color,d=p.distance*H,parallel=p.source==='平行光',point=p.source==='点光源';
    g.translate(x,y);g.rotate(rad);g.globalCompositeOperation='screen';
    const spread=point?tau:p.spread*pi/180,steps=parallel?Math.round(p.density*2):Math.round(p.density*5);
    const q=g.createRadialGradient(0,0,0,0,0,d);q.addColorStop(0,c);q.addColorStop(.5,c+'85');q.addColorStop(1,c+'00');
    g.fillStyle=parallel?c:q;
    if(!parallel)glow(g,0,0,135,c,p.amount*.86);
    for(let i=0;i<steps;i++){
      const u=(i+.5)/steps,z=(u-.5)*spread,s=p.amount*(.21+p.gain*(.39+.28*Math.cos(i*.41+t*1.8)+.19*Math.sin(i*3.7+t*2.3)));
      g.globalAlpha=unit(s*(parallel?.38:point?.8:unit(Math.min(u,1-u)*2/Math.max(.001,p.soft))));
      if(parallel){g.fillRect(-4900,(u-.5)*5500+55*Math.cos(t+i*.2),9800,(5200/steps)*(.18+rand(i)*.71));}
      else{g.fillStyle=q;g.beginPath();g.moveTo(0,0);g.arc(0,0,d,z-spread*.52/steps,z+spread*.52/steps);g.closePath();g.fill();}
    }
  }
  let streakCanvas;
  function streaks(g,p,t,x,y,rad){
    if(!streakCanvas){streakCanvas=document.createElement('canvas');streakCanvas.width=W;streakCanvas.height=H;}
    const a=streakCanvas.getContext('2d');a.clearRect(0,0,W,H);a.save();a.translate(x,y);
    const radial=p.mode==='放射',col=p.tone>0?'#ffffff':'#000000';a.fillStyle=col;
    for(let i=0;i<p.density*2;i++){
      const u=(i+(rand(i+3)-.5)*p.randomness)/p.density,phase=wrap(rand(i+29)+t*(.8+.3*rand(i+91)));
      a.save();a.rotate(radial?u*tau:rad);
      const z=(i%2?.57:1),dist=radial?p.gap*H+phase*1600:phase*4500-2250,Y=radial?0:(u-1)*2500;
      const b=p.weight*(1+p.variation*(rand(i*9)*2-1))*z,len=p.length*(.45+rand(i*7))*z;
      a.globalAlpha=unit(p.amount*Math.abs(p.tone)*(.75+.25*Math.cos(i+t*p.flicker*tau))*(i%2?.66:1));
      a.beginPath();a.moveTo(dist,Y);a.lineTo(dist+len,Y-b);a.lineTo(dist+len*.93,Y+b);a.closePath();a.fill();a.restore();
    }a.restore();
    if(p.shape!=='全画面'){
      a.save();a.globalCompositeOperation='destination-in';a.translate(p.gx*W,p.gy*H);a.scale(p.gw*960,p.gh*540);
      const mask=q=>{q.addColorStop(0,'#000');q.addColorStop(1-p.soft,'#000');q.addColorStop(1,'#0000');a.fillStyle=q;a.fillRect(-500,-500,1000,1000);};
      if(p.shape==='椭圆')mask(a.createRadialGradient(0,0,0,0,0,1));else for(const [u,v] of [[1,0],[-1,0],[0,1],[0,-1]])mask(a.createLinearGradient(0,0,u,v));a.restore();
    }g.drawImage(streakCanvas,0,0);
  }
  function air(g,p,t,smoke){
    const dark=smoke&&p.style==='深色烟',light=Math.round((p.light||0)*68);
    const color=smoke?'#'+(dark?[53,48,62]:p.style==='暖白烟'?[251,218,187]:[216,228,255]).map(v=>clamp(v+light,0,255).toString(16).padStart(2,'0')).join(''):p.color;
    for(let i=0;i<48;i++){
      const dep=.5+rand(i),s=(smoke?245:353)*p.scale/100*dep;
      const u=wrap(rand(i+15)+t*.046*dep),x=smoke&&p.side!=='全屏'?(p.side==='左侧'?u*.26:1-u*.26)*W:W*(u*1.6-.3);
      const y=smoke?H*(1.22-1.46*wrap(rand(i+88)+t*.077*dep)):H*(.48+.68*rand(i+211)+.09*Math.sin(t+i));
      glow(g,x,y,s,color,p.amount*(smoke?(p.style==='薄白烟'?.19:.36):.31));
    }
  }
  function ink(g,p,u,x,y,rad){
    g.translate(x,y);g.rotate(rad);g.fillStyle=p.color;g.globalAlpha=p.amount;
    const all=p.style==='全屏爆裂',sweep=p.style==='横向扫溅',s=p.scale/100*(all?2.25:1);
    g.scale(s,s);g.beginPath();
    for(let i=0;i<210;i++){
      const r=rand(i+471),a=rand(i)*tau,d=(i<80?200:660)*r,phase=unit(u*6-r*.65);
      if(!phase)continue;
      const x1=sweep?d*3-950:Math.cos(a)*d,y1=sweep?(rand(17*i)-.5)*650:Math.sin(a)*d;
      const m=phase*(i<80?24+rand(i+4)*75:3+rand(i+4)*17),w=m*(sweep?3:1+r);
      g.moveTo(x1+w,y1);g.ellipse(x1,y1,w,m,sweep?0:a,0,tau);
    }g.fill();
  }
  let aeBuf,aeTiny,aeWork,aeMask;
  const ensureBuf=(cur,w,h)=>{if(!cur||cur.width!==w||cur.height!==h){cur=document.createElement('canvas');cur.width=w;cur.height=h;}return cur;};
  const hexRgb=h=>{const s=/^#?([0-9a-f]{6})$/i.exec(h||'');const v=s?parseInt(s[1],16):0;return [(v>>16)&255,(v>>8)&255,v&255];};
  const BLEND_MAP={'正常':'source-over','滤色':'screen','叠加':'overlay','柔光':'soft-light','正片叠底':'multiply'};
  function paintAeCommon(g,src,kind,p,t,x,y,rad){
    if(kind==='gblur'){
      const r=p.radius;
      if(r<=.1)return true;
      aeBuf=ensureBuf(aeBuf,W,H);const b=aeBuf.getContext('2d');b.setTransform(1,0,0,1,0,0);b.clearRect(0,0,W,H);
      if(p.axis==='全部'){
        b.save();b.filter=`blur(${r}px)`;b.drawImage(src,0,0,W,H);b.filter='none';b.restore();
        g.clearRect(0,0,W,H);g.drawImage(aeBuf,0,0,W,H);return true;
      }
      const horiz=p.axis==='仅水平',taps=8;
      let k=0;
      b.save();
      for(let i=-taps;i<=taps;i++){
        const off=(i/taps)*r*1.8;
        b.globalAlpha=1/(++k);
        b.drawImage(src,horiz?off:0,horiz?0:off,W,H);
      }
      b.restore();
      g.clearRect(0,0,W,H);g.drawImage(aeBuf,0,0,W,H);return true;
    }
    if(kind==='dropshadow'){
      aeBuf=ensureBuf(aeBuf,W,H);const b=aeBuf.getContext('2d');b.setTransform(1,0,0,1,0,0);b.clearRect(0,0,W,H);
      const [cr,cg,cb]=hexRgb(p.color);
      b.save();
      b.shadowColor=`rgba(${cr},${cg},${cb},${unit(p.opacity)})`;
      b.shadowBlur=p.soft;
      b.shadowOffsetX=Math.cos(rad)*p.distance;
      b.shadowOffsetY=Math.sin(rad)*p.distance;
      b.drawImage(src,0,0,W,H);
      b.restore();
      g.clearRect(0,0,W,H);g.drawImage(aeBuf,0,0,W,H);return true;
    }
    if(kind==='aeglow'){
      if(p.intensity<=.001)return true;
      aeBuf=ensureBuf(aeBuf,W,H);const b=aeBuf.getContext('2d');b.setTransform(1,0,0,1,0,0);b.clearRect(0,0,W,H);
      const br=1+(1-p.threshold)*.9;const ct=1+p.threshold*2.1;
      b.save();b.filter=`brightness(${br.toFixed(2)}) contrast(${ct.toFixed(2)}) blur(${Math.max(1,p.radius)}px)`;
      b.drawImage(src,0,0,W,H);b.filter='none';
      if(p.color&&p.color.toLowerCase()!=='#ffffff'){
        b.globalCompositeOperation='source-atop';b.globalAlpha=.45;b.fillStyle=p.color;b.fillRect(0,0,W,H);
      }
      b.restore();
      g.save();g.globalCompositeOperation='screen';g.globalAlpha=unit(p.intensity);g.drawImage(aeBuf,0,0,W,H);
      if(p.intensity>1){g.globalAlpha=unit(p.intensity-1);g.drawImage(aeBuf,0,0,W,H);}
      g.restore();return true;
    }
    if(kind==='chroma'){
      const d=p.distance*p.amount;if(d<.2)return true;
      const tools=MW.Stage.compositeTools;
      if(p.mode==='径向'){
        aeBuf=ensureBuf(aeBuf,W,H);const b=aeBuf.getContext('2d');b.setTransform(1,0,0,1,0,0);b.clearRect(0,0,W,H);
        const z=d*.0018;b.drawImage(src,-W*z*.5,-H*z*.5,W*(1+z),H*(1+z));
        g.save();g.globalCompositeOperation='screen';g.globalAlpha=.5*p.amount;g.drawImage(aeBuf,0,0,W,H);g.restore();
        tools?.aux?.();tools?.drawChannels?.(g,src,d*.75);
        return true;
      }
      const ox=Math.cos(rad)*d,oy=Math.sin(rad)*d;
      aeBuf=ensureBuf(aeBuf,W,H);const b=aeBuf.getContext('2d');b.setTransform(1,0,0,1,0,0);
      g.clearRect(0,0,W,H);g.drawImage(src,0,0,W,H);
      g.save();g.globalCompositeOperation='screen';g.globalAlpha=.55*p.amount;
      for(const [tint,sx,sy] of [['#ff2848',-ox,-oy],['#24e8ff',ox,oy]]){
        b.globalCompositeOperation='source-over';b.clearRect(0,0,W,H);b.drawImage(src,0,0,W,H);
        b.globalCompositeOperation='multiply';b.fillStyle=tint;b.fillRect(0,0,W,H);
        b.globalCompositeOperation='destination-in';b.drawImage(src,0,0,W,H);
        g.drawImage(aeBuf,sx,sy,W,H);
      }
      b.globalCompositeOperation='source-over';
      g.restore();return true;
    }
    if(kind==='vignette'){
      if(p.amount<=.001)return true;
      const [cr,cg,cb]=hexRgb(p.color);
      const r0=Math.max(10,p.radius*960),r1=r0+Math.max(30,p.feather*960);
      g.save();g.translate(x,y);g.scale(1,1/Math.max(.3,p.roundness));
      const grad=g.createRadialGradient(0,0,r0,0,0,r1);
      grad.addColorStop(0,`rgba(${cr},${cg},${cb},0)`);
      grad.addColorStop(1,`rgba(${cr},${cg},${cb},${unit(p.amount)})`);
      g.fillStyle=grad;g.fillRect(-W*2,-H*2,W*4,H*4);g.restore();return true;
    }
    if(kind==='levels'||kind==='tint'){
      const ww=640,wh=360;
      aeWork=ensureBuf(aeWork,ww,wh);const wctx=aeWork.getContext('2d',{willReadFrequently:true});
      wctx.setTransform(1,0,0,1,0,0);wctx.clearRect(0,0,ww,wh);wctx.drawImage(src,0,0,ww,wh);
      const img=wctx.getImageData(0,0,ww,wh),data=img.data,a=unit(p.amount);
      if(kind==='levels'){
        const lo=Math.min(p.black,p.white-.01)*255,span=Math.max(1,p.white*255-lo),invG=1/Math.max(.2,p.gamma);
        const lut=new Uint8Array(256);
        for(let i=0;i<256;i++){const v=clamp((i-lo)/span,0,1);lut[i]=Math.round(Math.pow(v,invG)*255);}
        for(let i=0;i<data.length;i+=4){
          if(!data[i+3])continue;
          data[i]+=(lut[data[i]]-data[i])*a;
          data[i+1]+=(lut[data[i+1]]-data[i+1])*a;
          data[i+2]+=(lut[data[i+2]]-data[i+2])*a;
        }
      }else{
        const bcol=hexRgb(p.color),wcol=hexRgb(p.color2);
        for(let i=0;i<data.length;i+=4){
          if(!data[i+3])continue;
          const lum=(data[i]*.2126+data[i+1]*.7152+data[i+2]*.0722)/255;
          for(let c=0;c<3;c++){const mapped=bcol[c]+(wcol[c]-bcol[c])*lum;data[i+c]+=(mapped-data[i+c])*a;}
        }
      }
      wctx.putImageData(img,0,0);g.clearRect(0,0,W,H);g.drawImage(aeWork,0,0,W,H);return true;
    }
    if(kind==='mosaic'){
      const blk=Math.max(2,p.block),cols=clamp(Math.round(W/blk),2,960),rows=clamp(Math.round(H/blk),2,540);
      aeTiny=ensureBuf(aeTiny,cols,rows);const tc=aeTiny.getContext('2d');
      tc.imageSmoothingEnabled=true;tc.clearRect(0,0,cols,rows);tc.drawImage(src,0,0,cols,rows);
      if(p.amount>=.999)g.clearRect(0,0,W,H);
      g.save();g.globalAlpha=unit(p.amount);g.imageSmoothingEnabled=false;g.drawImage(aeTiny,0,0,W,H);g.restore();return true;
    }
    if(kind==='linearwipe'||kind==='radialwipe'){
      const frac=clamp(p.progress/100,0,1);
      if(frac<=0)return true;
      if(frac>=1){g.clearRect(0,0,W,H);return true;}
      aeBuf=ensureBuf(aeBuf,W,H);const b=aeBuf.getContext('2d');b.setTransform(1,0,0,1,0,0);b.clearRect(0,0,W,H);b.drawImage(src,0,0,W,H);
      aeMask=ensureBuf(aeMask,W,H);const mc=aeMask.getContext('2d');mc.setTransform(1,0,0,1,0,0);mc.clearRect(0,0,W,H);
      if(kind==='linearwipe'){
        const diag=Math.hypot(W,H),dx=Math.cos(rad)*diag/2,dy=Math.sin(rad)*diag/2;
        const grad=mc.createLinearGradient(960-dx,540-dy,960+dx,540+dy);
        const fz=clamp(p.feather/Math.max(1,diag),.0005,.45);
        const cut=clamp(frac,0,1);
        grad.addColorStop(0,'rgba(0,0,0,0)');
        grad.addColorStop(Math.max(0,cut-fz),'rgba(0,0,0,0)');
        grad.addColorStop(Math.min(1,cut+fz),'rgba(0,0,0,1)');
        grad.addColorStop(1,'rgba(0,0,0,1)');
        mc.fillStyle=grad;mc.fillRect(0,0,W,H);
      }else{
        const startRad=(p.startAngle-90)*pi/180,ccw=p.dir==='逆时针';
        const sweep=(1-frac)*tau,endRad=ccw?startRad-sweep:startRad+sweep;
        mc.save();
        if(p.feather>0)mc.filter=`blur(${p.feather}px)`;
        mc.fillStyle='#000';mc.beginPath();mc.moveTo(x,y);mc.arc(x,y,Math.hypot(W,H)*1.2,startRad,endRad,ccw);mc.closePath();mc.fill();
        mc.restore();
      }
      b.save();b.globalCompositeOperation='destination-in';b.drawImage(aeMask,0,0,W,H);b.restore();
      g.clearRect(0,0,W,H);g.drawImage(aeBuf,0,0,W,H);return true;
    }
    if(kind==='turbulence'){
      const amp=p.amount*42;if(amp<.2)return true;
      const step=Math.max(6,Math.round(p.scale*.18));
      aeBuf=ensureBuf(aeBuf,W,H);const b=aeBuf.getContext('2d');b.setTransform(1,0,0,1,0,0);b.clearRect(0,0,W,H);
      for(let yy=0;yy<H;yy+=step){
        const wave=Math.sin(yy/Math.max(8,p.scale)*3.2+t*2.4)*amp+Math.sin(yy/Math.max(8,p.scale)*7.1-t*1.6)*amp*.35;
        b.drawImage(src,0,yy*src.height/H,src.width,step*src.height/H,wave,yy,W,step);
      }
      g.clearRect(0,0,W,H);g.drawImage(aeBuf,0,0,W,H);return true;
    }
    if(kind==='ramp'){
      if(p.amount<=.001)return true;
      const grad=p.style==='径向'
        ?g.createRadialGradient(p.sx*W,p.sy*H,10,p.sx*W,p.sy*H,Math.max(40,Math.hypot((p.ex-p.sx)*W,(p.ey-p.sy)*H)))
        :g.createLinearGradient(p.sx*W,p.sy*H,p.ex*W,p.ey*H);
      grad.addColorStop(0,p.color);grad.addColorStop(1,p.color2);
      g.save();g.globalCompositeOperation=BLEND_MAP[p.blend]||'screen';g.globalAlpha=unit(p.amount);g.fillStyle=grad;g.fillRect(0,0,W,H);g.restore();return true;
    }
    return false;
  }
  function paint(g,src,l,k,u,elapsed){
    const def=defs.get(l.fx);if(!def)return false;
    const p={amount:1,cx:.5,cy:.5,angle:0,speed:1},kind=def.kind;
    for(const f of def.params){const v=k.v?.[f.key]??l.p[f.key];p[f.key]=f.options?(f.options.some(o=>o.value===v)?v:f.default):f.type==='color'?(/^#[0-9a-f]{6}$/i.test(v)?v:f.default):clamp(Number.isFinite(+v)?+v:f.default,f.min,f.max);}
    if(kind==='lut')p.lutdata=l.p.lutdata;
    const t=(elapsed??u*def.seconds)*p.speed,x=p.cx*W,y=p.cy*H,rad=p.angle*pi/180;
    if(MW.LensPixels.draw(g,src,kind,p,t))return true;
    g.save();try{
      if(paintAeCommon(g,src,kind,p,t,x,y,rad))return true;
      const a=p.amount,c=p.color;
      if(kind==='eyelid')eyelid(g,p);
      else if(kind==='shafts')shafts(g,p,t,x,y,rad);
      else if(kind==='streaks')streaks(g,p,t,x,y,rad);
      else if(kind==='ink')ink(g,p,u,x,y,rad);
      else if(kind==='fog'||kind==='vapor')air(g,p,t,kind==='vapor');
      else if(kind==='leak'){
        g.globalCompositeOperation='screen';g.translate(960,540);g.rotate(rad);
        for(let i=0;i<4;i++)glow(g,-950+Math.sin(t+i)*220,560*Math.cos(i*2.6+t),700+i*80,c,a*(.48+.21*Math.sin(i+t)));
      }else if(kind==='flare'){
        g.globalCompositeOperation='screen';const r=p.scale/100;glow(g,x,y,370*r,c,.5*a);glow(g,x,y,82*r,'#ffffff',a);
        for(let j=0;j<6;j++){const f=rand(j+11)*2.1;glow(g,x+(960-x)*f,y+(540-y)*f,(40+rand(j+9)*126)*r,j%2?'#69b4f7':c,a*.3);}
        g.translate(x,y);g.scale(1,.026);glow(g,0,0,907*r,c,a);
      }else if(kind==='vhs'){
        for(let i=0;i<65;i++){const yy=wrap(rand(i+88)+t*.29),h=2+rand(i)*36;g.globalAlpha=.8*a;g.drawImage(src,0,yy*src.height,src.width,h*src.height/H,Math.cos(i+t*21)*a*31,yy*H,W,h);}
        g.globalCompositeOperation='screen';g.globalAlpha=.13*a;g.filter='hue-rotate(87deg) saturate(4)';g.drawImage(src,17,0,W,H);g.filter='none';g.fillStyle='#98d9ff';for(let i=0;i<H;i+=5)g.fillRect(0,i,W,1);
      }else if(kind==='tremor'){
        const a=p.amp*(p.decay==='线性'?1-u:p.decay==='急停'?1-u**3:1),dx=p.axis==='仅垂直'?0:a*Math.sin(t*tau*p.freq+.7),dy=p.axis==='仅水平'?0:a*Math.sin(t*tau*p.freq*1.17+2.7);
        g.clearRect(0,0,W,H);g.drawImage(src,dx-a*W/H,dy-a,W+2*a*W/H,H+2*a);
      }else if(['radial','directional','zoomtrail','impact'].includes(kind)){
        const force=kind==='impact'?a*(1-u)**2:a;
        for(let j=1;j<=12;j++){
          const q=j/12;g.save();g.globalAlpha=force/(1+j*.67);g.translate(x,y);
          if(kind==='directional')g.translate(q*p.distance*Math.cos(rad),q*p.distance*Math.sin(rad));
          else if(kind==='radial')g.rotate(rad*q);else{const z=1+q*(p.zoom??.48);g.scale(z,z);}
          g.drawImage(src,-x,-y,W,H);g.restore();
        }
        if(kind==='impact'){
          const tools=MW.Stage.compositeTools;tools.aux();tools.drawChannels(g,src,force*p.split);
          g.fillStyle='#fff';g.globalAlpha=force*.42;for(let j=0;j<2050;j++){const n=j+Math.floor(t*30)*1903;g.fillRect(rand(n)*W,rand(n+162)*H,4,2);}
        }
      }
    }finally{g.restore();}return true;
  }
  MW.Optics={effects,groups,paint};
})(window.MW);
