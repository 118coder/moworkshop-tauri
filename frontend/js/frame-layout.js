/* 原稿保留原图锚点；只有实际可见区域相撞时才对当前帧做分区。 */
(() => {
  const masks = new WeakMap(), edgeMasks = new WeakSet(), W=1920,H=1080;
  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  // 工程像素与实际显示内容矩形间的唯一换算。不修改媒体或关键帧。
  const finite=(n,fallback=0)=>Number.isFinite(Number(n))?Number(n):fallback;
  const rules=(op,args)=>window.MW.Rules.call(op,args);
  const fit=(width,height,w=W,h=H,zoom=1)=>rules('fit',{width,height,w,h,zoom});
  const fromClient=(rect,x,y,w=W,h=H)=>rules('fromClient',{rect:{left:rect.left,top:rect.top,width:rect.width,height:rect.height},x,y,w,h});
  const localPoint=(point,origin=[0,0])=>rules('localPoint',{point,origin});
  const fixedBubble=({persistent,image,shape,chatHistory})=>rules('fixedBubble',{bubble:{persistent,image,shape,chatHistory}});
  const textOrigin=bubble=>rules('textOrigin',{bubble:{textX:bubble.textX,textY:bubble.textY}});
  window.MW.Coordinates=Object.freeze({fit,fromClient,localPoint,fixedBubble,textOrigin});
  function bounds(img){
    const pn=window.MW.Features?.Stage?.PortraitNorm;
    if(pn&&pn.bounds)return pn.bounds(img);
    if(!img)return [0,0,1,1];
    if(masks.has(img))return masks.get(img);
    const c=document.createElement('canvas'), n=128; c.width=c.height=n;
    let result=[0,0,1,1];
    try{
      const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0,n,n);
      const p=g.getImageData(0,0,n,n).data;let l=n,t=n,r=-1,b=-1;
      for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(p[(y*n+x)*4+3]>=30){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);}
      // 取四边和中央的透明度，区分贴边暗角/框饰与放在整张透明画布上的常驻人物。
      let centre=0,edges=[0,0,0,0];
      for(let i=0;i<n;i++){
        edges[0]+=p[(i*n)*4+3];edges[1]+=p[(i*n+n-1)*4+3];
        edges[2]+=p[i*4+3];edges[3]+=p[((n-1)*n+i)*4+3];
      }
      for(let y=40;y<88;y++)for(let x=40;x<88;x++)centre+=p[(y*n+x)*4+3];
      const mean=centre/(48*48);
      if(mean<64&&edges.every(sum=>sum/n>mean+18))edgeMasks.add(img);
      if(r>=l){
        // 向外留一个采样点的余量，防止缩小采样漏掉半透明的细发梢。
        l=Math.max(0,l-1);t=Math.max(0,t-1);r=Math.min(n-1,r+1);b=Math.min(n-1,b+1);
        result=[l/n,t/n,(r-l+1)/n,(b-t+1)/n];
      }
    }catch{} // 不可读的图片按整图处理
    masks.set(img,result);return result;
  }
  function box(sp){
    const img=sp.portrait&&MW.Stage.compositeTools.getImage(sp.portrait)?.img;
    const pn=window.MW.Features?.Stage?.PortraitNorm;
    if(pn&&pn.box){const nb=pn.box(sp,img);if(nb)return nb;}
    const top=sp.fit==='natural', scale=sp.scale||1, iw=img?.naturalWidth|| (top?700:460),ih=img?.naturalHeight||(top?1300:1000);
    const h=(top?ih:1000)*scale,w=h*iw/ih,[x,y,a,b]=bounds(img?.naturalWidth?img:null);
    return {x:sp.x+w*(x-(top?0:.5)),y:sp.y+h*(y-(top?0:1)),w:w*a,h:h*b};
  }
  const overlap=(a,b,gap=0)=>Math.min(a.x+a.w,b.x+b.w)+gap>Math.max(a.x,b.x)&&Math.min(a.y+a.h,b.y+b.h)+gap>Math.max(a.y,b.y);
  function isMatte(sp){
    if(!sp.persistent||sp.fit!=='natural'||!sp.portrait||Math.abs(sp.x)>2||Math.abs(sp.y)>2)return false;
    const img=MW.Stage.compositeTools.getImage(sp.portrait)?.img,k=sp.scale||1;
    if(!img?.naturalWidth||Math.abs(img.naturalWidth*k-W)>3||Math.abs(img.naturalHeight*k-H)>3)return false;
    bounds(img);
    const pn=window.MW.Features?.Stage?.PortraitNorm;
    return pn&&pn.isEdgeMasked?pn.isEdgeMasked(img):edgeMasks.has(img);
  }
  function mattes(scene){return (scene.sprites||[]).filter(s=>s.alpha>0&&isMatte(s));}
  // 回声原图的左上角、负坐标和重叠都属于构图，不是自动站位的建议值。
  const autoPlace=s=>!s.persistent&&s.fit!=='natural'&&!s.curvePath;
  function actors(scene,drag){
    let list=(scene.sprites||[]).filter(s=>s.alpha>0&&!isMatte(s));
    list=list.filter(s=>!s.persistent||!s.portrait||!list.some(t=>!t.persistent&&t.portrait===s.portrait));
    const items=list.map(source=>({...source,source,box:box(source)}));
    const hasInteractive = items.some((s) => s.interactive);
    // 常驻立绘位置由脚本 <animation> 固定，不参与角色避让：否则每句角色数/重叠变化
    // 都会重算它的 x/y/scale，表现为「位置乱飘」。避让只作用于非常驻角色。
    const movers=items.filter(autoPlace);
    if(!hasInteractive && movers.length>1 && movers.some((a,i)=>movers.slice(i+1).some(b=>overlap(a.box,b.box,22)))){
      movers.sort((a,b)=>a.box.x+a.box.w/2-b.box.x-b.box.w/2||a.slot-b.slot);
      const width=(W-48)/movers.length;
      movers.forEach((s,i)=>{
        const b=s.box,k=Math.min(1,Math.max(1,width-32)/b.w,(H-40)/b.h),h=k*b.h;
        const x=24+width*(i+.5)-b.w*k/2,y=clamp(b.y+b.h-h,20,Math.max(20,H-h));
        s.x=x+(s.x-b.x)*k;s.y=y+(s.y-b.y)*k;s.scale=(s.scale||1)*k;s.box={x,y,w:b.w*k,h};
      });
    }
    if(drag?.layout)for(const s of items){const old=drag.layout.find(a=>a.source===s.source);if(!old)continue;
      Object.assign(s,old);s.x+=s.source.x-drag.originX;s.y+=s.source.y-drag.originY;s.box=box(s);}
    return items.sort((a,b)=>Number(!!a.primary)-Number(!!b.primary)||Number(!!b.persistent)-Number(!!a.persistent));
  }
  // 用绘制立绘时同一组矩阵投影可见区域，避免旋转后仍拿原宽高作判断。
  function project(b,m){
    const cx=b.x+b.w/2,cy=b.y+b.h/2;
    const w=Math.abs(m.a)*b.w+Math.abs(m.c)*b.h,h=Math.abs(m.b)*b.w+Math.abs(m.d)*b.h;
    return {x:m.a*cx+m.c*cy+m.e-w/2,y:m.b*cx+m.d*cy+m.f-h/2,w,h};
  }
  const easeOut = (k) => 1 - Math.pow(1 - clamp(k, 0, 1), 3);
  const easeInOut = (k) => { const x = clamp(k, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  function ivState(sp, t) {
    const iv = sp && sp.interactive;
    if (!iv || t == null) return { dx: 0, dy: 0, scale: 1, alphaMul: 1, dim: 1, blur: 0, portrait: sp?.portrait || '' };
    const enterP = iv.enterDur > 0 ? easeOut((t - (iv.enterStart || 0)) / iv.enterDur) : 1;
    const exitRaw = String(iv.weaken || '');
    const exitMode = exitRaw.startsWith('exit:') ? exitRaw.slice(5) : (iv.role === 'exiting' ? 'slidefade' : '');
    const exitP = iv.exitDur > 0 && t >= (iv.exitStart || 0) ? easeInOut((t - iv.exitStart) / iv.exitDur) : 0;
    const stateP = iv.stateDur > 0 ? easeOut((t - (iv.stateStart || 0)) / iv.stateDur) : 1;
    const targetActive = iv.role === 'active' ? 1 : 0;
    const fromActive = iv.wasActive ? 1 : 0;
    const activeness = fromActive + (targetActive - fromActive) * stateP;
    // 退场中的精灵只播退场预设，不再叠加待命后退/下沉位移。
    const exitingNow = iv.role === 'exiting' || exitRaw.startsWith('exit:');
    const deact = exitingNow ? 0 : clamp(1 - activeness, 0, 1);
    // 退场预设：instant 不产生帧；fade 只淡出；slide 只滑出；slidefade 滑出并淡出（默认，兼容旧工程）。
    const exitSlide = exitMode !== 'instant' && exitMode !== 'fade';
    const exitFade = exitMode !== 'instant' && exitMode !== 'slide';
    const dx = (1 - enterP) * (iv.enterDx || 0) + (exitSlide ? exitP * (iv.exitDx || 0) : 0) + deact * (iv.backDx || 0);
    const dy = deact * (iv.downDy || 0);
    let alphaMul = enterP * (exitFade ? (1 - exitP) : 1);
    const rate = clamp((iv.weakenRate ?? 65) / 100, 0, 1);
    const dim = iv.weaken === 'dim' ? 1 - deact * 0.62 * rate : 1;
    if (iv.weaken === 'opacity') alphaMul *= 1 - deact * 0.65 * rate;
    const blur = iv.weaken === 'blur' ? deact * 8 * rate : 0;
    let portrait = sp.portrait || '';
    let scale = iv.seatScale > 0 ? iv.seatScale : 1;
    if (Array.isArray(iv.switches) && iv.switches.length) {
      let swAt = -1;
      for (const sw of iv.switches) {
        if (t >= sw.frame && sw.portrait) { portrait = sw.portrait; swAt = sw.frame; }
      }
      if (swAt >= 0) {
        const dt = t - swAt;
        if (dt >= 0 && dt < 9) scale *= 1 + 0.025 * Math.sin((dt / 9) * Math.PI);
      }
    }
    return { dx, dy, scale, alphaMul, dim, blur, portrait };
  }
  // 立绘位置过渡：从 (x+dx, y+dy) 用 dur 帧缓动滑到 (x, y)（互动开/关时普通站位<->座位）。
  function slideState(sp,t){
    const s=sp&&sp.slide;
    if(!s||!(s.dur>0)||t==null)return {dx:0,dy:0};
    const p=easeInOut((t-(s.start||0))/s.dur);
    return {dx:(1-p)*(s.dx||0),dy:(1-p)*(s.dy||0)};
  }
  function motion(sp,act,t){
    const matrix=new DOMMatrix();
    const iv=ivState(sp,t), sl=slideState(sp,t);
    const dx=(act?.dx||0)+iv.dx+sl.dx, dy=(act?.dy||0)+iv.dy+sl.dy, sc=(act?.scale||1)*(iv.scale||1), rot=act?.rot||0;
    if(!dx&&!dy&&!rot&&sc===1)return matrix;
    const pn=window.MW.Features?.Stage?.PortraitNorm;
    let x=sp.x,y=sp.y;
    if(pn&&sp.interactive&&(pn.isNaturalInteractive(sp)||sp.fit!=='natural')){const eff=pn.effective(sp);x=eff.x;y=eff.y;}
    if(sp.fit==='natural'&&!(pn&&pn.isNaturalInteractive(sp))){
      const img=sp.portrait&&MW.Stage.compositeTools.getImage(sp.portrait)?.img;
      x+=(img?.naturalWidth||700)*(sp.scale||1)/2;y+=(img?.naturalHeight||1300)*(sp.scale||1)/2;
    }
    return matrix.translateSelf(x+dx,y+dy).rotateSelf(rot*180/Math.PI).scaleSelf(sc).translateSelf(-x,-y);
  }
  // 固定原始左右顺序；合并冲突区间求最小水平位移。只有总宽超出画布才等比缩小。
  // 不写回素材或关键帧，倒拖与跳帧可复算。自由叠放不参与这里的避让。
  function separate(items){
    if(items.length<2)return;
    const sorted=[...items].sort((a,b)=>(a.order??(a.box.x+a.box.w/2))-(b.order??(b.box.x+b.box.w/2))||a.slot-b.slot);
    const gap=Math.min(20,480/sorted.length);
    const conflict=sorted.some((a,i)=>sorted.slice(i+1).some(b=>{
      const l=a.moving,r=b.moving;
      return l.x+l.w+gap>r.x&&l.y<r.y+r.h+gap&&r.y<l.y+l.h+gap;
    }));
    if(!conflict)return;
    const total=sorted.reduce((n,s)=>n+s.moving.w,0),room=W-32-gap*(sorted.length-1);
    const k=Math.min(1,room/Math.max(total,1)),free=Math.max(0,room-total*k);
    const groups=[];let offset=16;
    for(const s of sorted){
      const b=s.moving,goal=b.x+b.w*(1-k)/2-offset;
      let block={sum:goal,n:1};
      while(groups.length){
        const prev=groups.at(-1);
        if(prev.sum/prev.n<=block.sum/block.n)break;
        groups.pop();block.sum+=prev.sum;block.n+=prev.n;
      }
      groups.push(block);offset+=b.w*k+gap;
    }
    offset=16;let i=0;
    for(const {sum,n} of groups){
      const start=clamp(sum/n,0,free);
      for(let j=0;j<n;j++){
        const s=sorted[i++],b=s.moving,dx=offset+start-k*b.x,dy=(1-k)*(b.y+b.h);
        s.local.preMultiplySelf(new DOMMatrix([k,0,0,k,dx,dy]));
        s.moving=project(s.box,s.local);offset+=b.w*k+gap;
      }
    }
  }
  // 透明模板和主舞台各有镜头。只在屏幕边界真的相交时联排，
  // 通过逆镜头还原各自绘制坐标；生成的布局不会写回位置或关键帧。
  function separateScreen(items){
    items=items.filter(autoPlace);
    if(items.length<2||!items.some((a,i)=>items.slice(i+1).some(b=>overlap(a.screenBox,b.screenBox,0))))return;
    const projected=[];
    for(const s of items){
      const view=s.viewMatrix;
      if(Math.abs(view.a*view.d-view.b*view.c)<1e-8)continue;
      projected.push({s,slot:projected.length,order:s.order??(s.box.x+s.box.w/2),box:s.box,
        local:DOMMatrix.fromMatrix(s.screen),moving:s.screenBox});
    }
    separate(projected);
    for(const {s,local,moving} of projected){
      s.screen=local;s.screenBox=moving;
      s.local=s.viewMatrix.inverse().multiply(local);s.moving=project(s.box,s.local);
      s.head=project({...s.box,h:s.box.h*.32},local);
    }
  }
  function animate(scene,drag,primary,live,t){
    const items=actors(scene,drag);
    for(const s of items){
      s.act=MW.Stage.compositeTools.actFor(s.name,live,primary);
      s.local=motion(s,s.act,t);s.moving=project(s.box,s.local);
    }
    const needSep = (items.some(s=>s.act)||drag?.layout) && !items.some(s=>s.interactive?.role==='exiting');
    // 常驻立绘不参与二次分离，位置只由脚本决定，避免随其它角色动作漂移。
    if(needSep)separate(items.filter(autoPlace));
    if(primary)items.sort((a,b)=>Number(a.name===primary)-Number(b.name===primary));
    return items;
  }

  // 优先保留锚点；仅在冲突时沿障碍物边缘寻找空位。主框比头部保护区优先。
  function place(b,blocks,heads,bodies){
    const obstacles=blocks.concat(heads,bodies),gap=18;
    if(!obstacles.some(a=>overlap(a,b,gap)))return;
    const xs=new Set([b.x,32,W-b.w-32,(W-b.w)/2]),ys=new Set([b.y,32,H-b.h-32,(H-b.h)/2]);
    for(const a of obstacles){xs.add(a.x-b.w-gap);xs.add(a.x+a.w+gap);ys.add(a.y-b.h-gap);ys.add(a.y+a.h+gap);}
    const cost=(x,y,a)=>Math.max(0,Math.min(a.x+a.w,x+b.w)-Math.max(a.x,x)+gap)*
      Math.max(0,Math.min(a.y+a.h,y+b.h)-Math.max(a.y,y)+gap);
    let best=Infinity,left=b.x,top=b.y;
    for(const xx of xs)for(const yy of ys){
      const x=clamp(xx,0,W-b.w),y=clamp(yy,0,H-b.h);
      const score=blocks.reduce((n,a)=>n+cost(x,y,a),0)*1e8+heads.reduce((n,a)=>n+cost(x,y,a),0)*1e4+bodies.reduce((n,a)=>n+cost(x,y,a),0)*.1+Math.hypot(x-b.x,y-b.y);
      if(score<best){best=score;left=x;top=y;}
    }
    b.x=left;b.y=top;
  }
  function replay(scene,arranged){
    const boxes=[], n=Math.min(scene.dice?.items.length||0,4);
    if(n)boxes.push({type:'dice',x:380,y:508-54*n,w:1160,h:28+108*n});
    const names=Object.keys(scene.hp||{}).slice(0,8);
    if(!names.length)return boxes;
    const cast=arranged||actors(scene),heads=cast.map(s=>s.head||{...s.box,h:s.box.h*.32});
    for(const [i,name] of names.entries()){
      const col=i%2, row=Math.floor(i/2);
      const card={type:'hp',name,x:col?48:1312,y:row<2?24+row*146:776+(row-2)*146,w:560,h:128};
      place(card,boxes,heads,cast.map(s=>s.screenBox||s.box));
      boxes.push(card);
    }
    return boxes;
  }
  function chatOf(source){
    if(source?.chatHistory==null)return null;
    return MW.S.tl?.chatWindows?.[source.chatHistory]||null;
  }
  function bubbles(seg,raw,arranged,reserved=replay(seg.scene),covered=false){
    if(!raw.length)return [];
    const items=raw.map(source=>{
      const b={...source,source},chat=chatOf(source);b.chatData=chat;
      if(chat){
        b.media=b.media||chat.window;b.image=chat.image||b.image;b.imageScale=chat.imageScale||b.imageScale;
        b.x=chat.x;b.y=chat.y;b.w=chat.w;b.h=chat.h;
      }
      const img=b.image&&MW.Stage.compositeTools.getImage(b.image)?.img;
      const fixed=fixedBubble(b);
      // 回声 load_image：int(原图尺寸 * scale)（向零截断），底图缩放后再按 pos 原坐标贴图。
      const width=img?.naturalWidth?Math.max(1,Math.trunc(img.naturalWidth*(b.imageScale??1))):(b.w||W);
      const height=img?.naturalHeight?Math.max(1,Math.trunc(img.naturalHeight*(b.imageScale??1))):(b.h||240);
      // 超出舞台仅裁切，不缩图、夹紧坐标，或依据名字改写常驻条。
      b.w=fixed?width:Math.min(W,width);b.h=fixed?height:Math.min(H,height);
      if(!fixed){b.x=clamp(b.x??0,0,W-b.w);b.y=clamp(b.y??0,0,H-b.h);}
      return b;
    }).sort((a,b)=>Number(!!a.persistent)-Number(!!b.persistent));
    const blocks=reserved.slice(),custom=!covered&&MW.DialogDesign?.current();
    if(custom&&seg.dialogue){const w=19.2*custom.宽度;blocks.push({x:(W-w)*custom.横向位置/100,y:Math.max(0,H-custom.高度-custom.离底),w,h:custom.高度});}
    const layout=arranged||actors(seg.scene);
    const bodies=layout.map(s=>s.screenBox||s.box);
    const heads=layout.map(s=>s.head||{...s.box,h:s.box.h*.32});
    for(const b of items){
      // 常驻地点条的位置由脚本/媒体坐标固定，不随角色/对话变化重排：
      // 用户图2里设定 (1557,44)，预览播放必须落回同一坐标。原「贴顶让位」每帧
      // 依据障碍重算 x，导致同一常驻气泡位置逐句漂移、且与编辑器所见不一致。
      // 仅在气泡真的不在顶边时才回退到旧的压缩底图逻辑（极端冲突工程）。
      // 图片主框/透明底气泡是用户的原始构图，不自动平移整张底图。
      if (b.shape === 'none') continue;
      // 常驻气泡(地点条/常驻提示)位置由脚本/媒体坐标固定，不参与自动避让：
      // 否则每句台词角色数/对话位置变化都会重算它的 x/y，表现为「位置乱飘」，
      // 且与媒体编辑器里设定的原始坐标不一致。避让只作用于当前句的非常驻气泡。
      if (!b.persistent && !b.image) place(b, blocks, heads, []);
      const above=b.namePlate&&b.header&&!b.image?30:0;
      if(!(b.persistent&&b.w>=W-8&&b.h>=H-8))blocks.push({...b,y:b.y-above,h:b.h+above});
    }
    return items;
  }
  window.MW.FrameLayout={actors,mattes,isMatte,replay,bubbles,box,animate,project,bounds,separate,separateScreen,chatOf,ivState,slideState};
})();
