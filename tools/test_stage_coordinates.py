"""预览边界、气泡坐标与演出台右键。使用隔离工程和已有 Edge。"""
import base64,json,os,socket,subprocess,sys,tempfile,time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1];TMP=ROOT/'.build-tmp';TMP.mkdir(exist_ok=True)
os.environ['TEMP']=os.environ['TMP']=str(TMP)
sys.path.insert(0,str(Path(__file__).resolve().parent))
from release_paths import default_server,default_frontend
SERVER=default_server(ROOT)
FRONT=default_frontend(ROOT)
def run(page,url):
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_default_timeout(10000)
 page.goto(url+'?mode=pro&shot=coordinates',wait_until='networkidle')
 page.evaluate('async()=>{await MW.replaceProject(()=>MW.api.sample());MW.S.view.quality="full"}')
 result=page.evaluate(r'''async()=>{
  MW.S.doc.media+="\n坐标字体 = Text(fontsize=40,line_limit=20,color=(0,0,0,255))\n坐标气泡 = Bubble(filepath='empty',Main_Text='$坐标字体',Header_Text=None,pos=(300,180),mt_pos=(128,32),line_distance=1.5,line_num_est=4)\n";
  MW.S.doc.rgl='<background>:white\n<bubble>:坐标气泡("","测")\n[KP]:对照';await MW.compileNow();
  const tl=MW.S.tl,seg=tl.segments.find(s=>s.scene.bubbles.some(b=>b.media==='坐标气泡')&&s.frames>0);
  if(!seg)throw Error('测试气泡没有编译');
  const b=seg.scene.bubbles.find(b=>b.media==='坐标气泡'),fixed=MW.FrameLayout.bubbles(seg,[b],[],[])[0];
  const dest=document.createElement('canvas');dest.width=1920;dest.height=1080;
  const proto=CanvasRenderingContext2D.prototype,fill=proto.fillText,trace=[];
  try{proto.fillText=function(text,x,y,...args){if(text==='测'){const m=this.getTransform();trace.push({x:m.e/m.a,y:m.f/m.d,pen:[x,y],scale:[m.a,m.d]});}return fill.call(this,text,x,y,...args);};MW.Stage.proof(dest,MW.S.doc,tl,seg.start);}
  finally{proto.fillText=fill;}
  return {compiled:{x:b.x,y:b.y,textX:b.textX,textY:b.textY},fixed:{x:fixed.x,y:fixed.y,fontSize:fixed.fontSize},trace};
 }''')
 print('气泡真实绘制',result,flush=True)
 assert result['compiled']=={'x':300,'y':180,'textX':128,'textY':32}
 assert result['fixed']['x']==300 and result['fixed']['y']==180
 assert result['trace'] and all(abs(t['x']-428)<1e-6 and abs(t['y']-212)<1e-6 for t in result['trace'])
 print('PASS 真实内核编译 -> 帧布局 -> Canvas绘制，气泡原点和文本局部坐标一致',flush=True)
 page.wait_for_function("()=>window.MWEcho&&typeof MWEcho.reload==='function'",timeout=15000)
 page.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({kind:'media',type:'Bubble'})}")
 page.locator('#echoNormal :text-is("坐标气泡"):visible').first.click();page.locator('#cvInner .cv-bubble-text').first.wait_for()
 pos=page.evaluate('''()=>{const m=MWEcho.state.media.find(m=>m.name==='坐标气泡');const node=document.querySelector('#cvInner .cv-obj');return {style:[node.style.left,node.style.top],args:m.args}}''')
 assert pos['style']==['300px','180px'],pos
 box=None
 for attempt in range(3):
  page.evaluate("MWEcho.state.pickPos=true;MWEcho.state.pickKey='mt_pos'")
  page.wait_for_timeout(120)
  box=page.locator('#cvInner').bounding_box();page.mouse.click(box['x']+556*box['width']/1920,box['y']+276*box['height']/1080)
  try:
   page.wait_for_function("JSON.stringify(MWEcho.state.media.find(m=>m.name==='坐标气泡').args.mt_pos)==='[256,96]'",timeout=3500)
   break
  except Exception:
   if attempt==2: raise
 assert page.evaluate("JSON.stringify(MWEcho.state.media.find(m=>m.name==='坐标气泡').args.pos)")=='[300,180]'
 # Resize the media viewport and drag the real text anchor, then pick it back.
 for width,height in [(900,560),(1600,900)]:
  page.set_viewport_size({'width':width,'height':height});page.wait_for_timeout(100)
  box=page.locator('#cvInner').bounding_box();vp=page.locator('#cvViewport').bounding_box()
  assert box['x']>=vp['x']-1 and box['x']+box['width']<=vp['x']+vp['width']+1,(box,vp)
  handle=page.evaluate("MWEcho.debug.ipwDots().find(d=>d.fields.includes('mt_pos'))")
  dot=page.locator(f'.ipw-dot[data-ipw="{handle["id"]}"][data-p="p1"]');d=dot.bounding_box()
  page.mouse.move(d['x']+d['width']/2,d['y']+d['height']/2);page.mouse.down()
  page.mouse.move(box['x']+700*box['width']/1920,box['y']+340*box['height']/1080,steps=6)
  live=page.evaluate("()=>{const l=document.querySelector('#cvInner [data-slot=main]');return [l.style.left,l.style.top]}")
  assert live==['400px','160px'],live
  page.mouse.up()
  page.wait_for_function("JSON.stringify(MWEcho.state.media.find(m=>m.name==='坐标气泡').args.mt_pos)==='[400,160]'")
  box=None
  for attempt in range(3):
   page.evaluate("MWEcho.state.pickPos=true;MWEcho.state.pickKey='mt_pos'")
   page.wait_for_timeout(120)
   box=page.locator('#cvInner').bounding_box();page.mouse.click(box['x']+556*box['width']/1920,box['y']+276*box['height']/1080)
   try:
    page.wait_for_function("JSON.stringify(MWEcho.state.media.find(m=>m.name==='坐标气泡').args.mt_pos)==='[256,96]'",timeout=3500)
    break
   except Exception:
    if attempt==2: raise
 print('PASS 素材视口尺寸变化、实际拖动文本锚点及反向坐标设置',flush=True)
 page.set_viewport_size({'width':1440,'height':900});page.wait_for_timeout(80)
 page.evaluate('''async()=>{await MW.compileNow();await MW.api.save('坐标往返',MW.S.doc);const r=await MW.api.load('坐标往返');const tl=(await MW.api.compile(r.doc)).timeline,b=tl.segments.flatMap(s=>s.scene.bubbles).find(b=>b.media==='坐标气泡');if(!b||b.x!==300||b.y!==180||b.textX!==256||b.textY!==96)throw Error('保存重开坐标不一致 '+JSON.stringify(b));}''')
 print('PASS 素材编辑预览原点、点击设置文本相对坐标、保存重开',flush=True)
 image=page.evaluate(r"""async()=>{
  const canvas=document.createElement('canvas');canvas.width=2400;canvas.height=1400;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,2400,1400);
  const url=canvas.toDataURL(),rec=MW.Stage.compositeTools.getImage(url);await rec.img.decode();await new Promise(r=>setTimeout(r,0));
  const tl=structuredClone(MW.S.tl),seg=tl.segments.find(s=>s.scene.bubbles.some(b=>b.media==='坐标气泡')&&s.frames>0);
  const b=structuredClone(seg.scene.bubbles.find(b=>b.media==='坐标气泡'));
  Object.assign(b,{image:url,imageScale:1.5,shape:'image',x:-128,y:80,textX:-32,textY:0});seg.scene.bubbles=[b];
  const fixed=MW.FrameLayout.bubbles(seg,[b],[],[])[0],dest=document.createElement('canvas');dest.width=1920;dest.height=1080;
  const p=CanvasRenderingContext2D.prototype,fill=p.fillText,trace=[];
  try{p.fillText=function(text,x,y,...args){if(text==='测'){const m=this.getTransform();trace.push([m.e/m.a,m.f/m.d]);}return fill.call(this,text,x,y,...args);};MW.Stage.proof(dest,MW.S.doc,tl,seg.start);}finally{p.fillText=fill;}
  return {box:[fixed.x,fixed.y,fixed.w,fixed.h],trace};
 }""")
 assert image['box']==[-128,80,3600,2100] and image['trace']==[[-160,80]],image
 print('PASS 超大图片气泡保持3600x2100、负原点/负文本偏移/零偏移真实绘制',flush=True)

 # 不只验证 translate：拿真实媒体页的测试字与舞台最终像素作比较。
 page.evaluate(r"""async()=>{
   MW.S.doc.media+="\n地点测试字 = Text(fontsize=28,line_limit=27,color=(245,0,145,255))\n地点标尺 = Bubble(filepath='empty',Main_Text='$地点测试字',Header_Text=None,pos=(0,0),mt_pos=(582,16),align='center',vertical_align='top',line_distance=1.5,line_num_est=1)\n旋转标尺 = Bubble(filepath='empty',Main_Text='$地点测试字',pos=(60,50),mt_pos=(300,80),mt_rotate=90,align='right',vertical_align='bottom',line_distance=0.75,line_num_est=3)\n";
   const title='测试文本'.repeat(7).slice(0,27);
   MW.S.doc.rgl='<background>:white\n<bubble>:地点标尺("","'+title+'")\n[KP]:对照\n<bubble>:旋转标尺("","测")\n[KP]:对照';
   await MW.compileNow();await MW.setMode('normal');await MWEcho.reload();MWEcho.open({kind:'media',type:'Bubble'});
 }""")
 page.locator('#echoNormal :text-is("地点标尺"):visible').first.click()
 page.wait_for_function("()=>document.querySelector('#cvInner [data-slot=main] canvas')?.parentElement.style.left==='582px'")
 coords=page.evaluate(r"""()=>{
   const tl=MW.S.tl;
   const get=name=>{const seg=tl.segments.find(s=>s.frames>0&&s.scene.bubbles.some(b=>b.media===name));return [seg,seg.scene.bubbles.find(b=>b.media===name)]};
   const [seg,b]=get('地点标尺'),[rot,r]=get('旋转标尺');
   const assert=(ok,info)=>{if(!ok)throw Error(JSON.stringify(info))};
   const cv=document.querySelector('#cvInner [data-slot=main] canvas'),layer=cv.parentElement;
   const bounds=(canvas,x,y,w,h,offsetX,offsetY,scale)=>{
     const px=canvas.getContext('2d').getImageData(x,y,w,h).data;
     let l=w,t=h,right=-1,bottom=-1;
     for(let j=0;j<h;j++)for(let i=0;i<w;i++){
       const k=(j*w+i)*4;if(px[k+3]<96||px[k]<170||px[k+1]>110||px[k+2]<70)continue;
       l=Math.min(l,i);right=Math.max(right,i);t=Math.min(t,j);bottom=Math.max(bottom,j);
     }
     assert(right>=0,['no title pixels',canvas.width,canvas.height]);
     return [(l+x)/scale+offsetX,(t+y)/scale+offsetY,(right+1+x)/scale+offsetX,(bottom+1+y)/scale+offsetY];
   };
   const sample=bounds(cv,0,0,cv.width,cv.height,parseFloat(layer.style.left)+parseFloat(cv.style.left),parseFloat(layer.style.top)+parseFloat(cv.style.top),1);
   const results=[];
   for(const scale of [1,.5]){
     const dst=document.createElement('canvas');dst.width=1920*scale;dst.height=1080*scale;
     MW.Stage.proof(dst,MW.S.doc,tl,seg.start);
     const ink=bounds(dst,500*scale,0,920*scale,100*scale,0,0,scale);
     assert(ink.every((v,i)=>Math.abs(v-sample[i])<=3),{sample,ink,scale});
     assert(Math.abs((ink[0]+ink[2])/2-960)<6&&Math.abs((ink[1]+ink[3])/2-37)<6,{ink,scale});
     results.push(ink);
   }
   const one={...b,text:'测',spans:[{text:'测'}]},ref=MW.Stage.bubbleText(one);
   assert(Math.abs(ref.x+ref.w/2-960)<1.1&&ref.y===16&&ref.h===42,ref);
   for(const align of ['left','center','right'])for(const verticalAlign of ['top','center','bottom'])for(const lineDistance of [.75,1.5,3]){
     const m=MW.Stage.bubbleText({...one,align,verticalAlign,lineDistance,lineNumEst:3,text:'测\n测',spans:[{text:'测\n测'}]});
     const x=582+(756-m.w)*({left:0,center:.5,right:1}[align]),y=16+28*lineDistance*({top:0,center:.5,bottom:1}[verticalAlign]);
     assert(m.lineCount===2&&Math.abs(m.x-x)<1.1&&Math.abs(m.y-y)<1.1&&m.h===56*lineDistance,{m,x,y});
   }
   const rm=MW.Stage.bubbleText(r);
   assert(r.textRotate===90&&Math.abs(rm.x-297)<.01&&Math.abs(rm.w-21)<.01&&Math.abs(rm.y+rm.h-886)<.01,{rm,angle:r.textRotate});
   const dest=document.createElement('canvas');dest.width=1920;dest.height=1080;MW.Stage.proof(dest,MW.S.doc,tl,rot.start);
   const rotated=bounds(dest,260,800,100,130,0,0,1);
   // 回声行表面基线上伸部=SourceHan hhea ascent(1.16em→33px)；旋转后墨迹相对行框下移/左移 33px 基线。
   assert(Math.abs((rotated[0]+rotated[2])/2-296.5)<4&&Math.abs(rotated[3]-884)<5,rotated);
   const plan=MW.Rules.call('bubbleGeometry',{name:'旋转标尺',media:MW.S.doc.media,config:MW.S.doc.config});
   for(const key of ['x','y','textX','textY','textRotate','fontSize','lineLimit','lineDistance','lineNumEst','align','verticalAlign'])
     assert(plan[key]===r[key],[key,plan[key],r[key]]);
   const S=MW.S,old={playing:S.playing,time:S.time},quality=S.view.quality;
   let playing,thumb;
   try{
     S.view.quality='full';S.playing=true;S.time=seg.start;
     assert(MW.Stage.draw(seg.start,true),'playback not ready');
     playing=bounds(document.querySelector('#stageCanvas'),500,0,920,100,0,0,1);
     assert(playing.every((v,i)=>v===results[0][i]),{playing,results});
     const small=MW.Stage.renderThumb(seg,960,540);
     thumb=bounds(small,250,0,460,50,0,0,.5);
     assert(thumb.every((v,i)=>Math.abs(v-sample[i])<=3),{thumb,sample});
   }finally{Object.assign(S,old);S.view.quality=quality;}
   return {sample,results,rotated,playing,thumb,frame:seg.start};
 }""")
 print('PASS 地点标尺媒体与舞台像素、27 组行框、旋转',coords,flush=True)
 if factor==1 and os.getenv('MW_CLI'):
  with tempfile.TemporaryDirectory(dir=TMP) as d:
   project=Path(d)/'标尺.json';project.write_text(json.dumps(page.evaluate('MW.S.doc'),ensure_ascii=False),'utf8')
   args=dict(generate=True,format='png',start=coords['frame'],width=1920)
   res=subprocess.run([os.environ['MW_CLI'],'render',project,'--projects',d,'--frontend',FRONT,'--args',json.dumps(args)],capture_output=True,timeout=120)
   assert res.returncode==0,res.stderr.decode(errors='replace')
   png=Path(json.loads(res.stdout)['path']).read_bytes()
   exported=page.evaluate("""async data=>{
     const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();
     if(img.width!==1920||img.height!==1080)throw Error('wrong export size');
     const c=document.createElement('canvas');c.width=1920;c.height=100;
     const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
     const px=ctx.getImageData(0,0,1920,100).data;
     let l=1920,t=100,r=-1,b=-1;
     for(let y=0;y<100;y++)for(let x=500;x<1420;x++){
       const i=(y*1920+x)*4;if(px[i+3]<96||px[i]<170||px[i+1]>110||px[i+2]<70)continue;
       l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
     }
     return [l,t,r+1,b+1];
   }""",base64.b64encode(png).decode())
   assert exported==coords['playing'],(exported,coords)
   print('PASS 实际出片 PNG 与播放标题边界一致',exported,flush=True)
 page.locator('#modeSwitch [data-mode=stage]').click();page.locator('#cmRack').wait_for()
 page.locator('#cmRack .cr-main').click(button='right',position={'x':400,'y':180})
 page.screenshot(path=str(TMP/'coordinates-menu.jpg'),quality=85) if os.getenv('MW_SHOTS') else None
 page.locator('#ctxRoot').get_by_text('添加文字容器',exact=True).click()
 text_id=page.evaluate("MW.Composer.doc.layers.findLast(l=>l.type==='文字').id")
 card=page.locator(f'[data-container="{text_id}"]');card.click(button='right')
 page.locator('#ctxRoot').get_by_text('上场',exact=True).click()
 page.wait_for_function('id=>!MW.Composer.doc.layers.find(l=>l.id===id).off',arg=text_id)
 before=page.evaluate('MW.Composer.doc.layers.length');card.click(button='right')
 page.locator('#ctxRoot').get_by_text('复制容器',exact=True).click();page.wait_for_function('n=>MW.Composer.doc.layers.length===n+1',arg=before)
 page.evaluate('MW.Composer.undo()');assert page.evaluate('MW.Composer.doc.layers.length')==before
 card.click(button='right');page.locator('#ctxRoot').get_by_text('编辑时间轴',exact=True).click();page.locator('#cmCanvas').wait_for()
 page.locator('#cmFrame').fill('12');page.locator('#cmFrame').press('Tab')
 page.locator('#cmCanvas').click(button='right');page.locator('#ctxRoot').get_by_text('记录关键帧',exact=True).click()
 assert page.evaluate('MW.Composer.layer.keys.some(k=>k.t===12)')
 page.locator('#cmCanvas').click(button='right');page.locator('#ctxRoot').get_by_text('锁定图层',exact=True).click()
 page.locator('#cmCanvas').click(button='right');assert page.locator('#ctxRoot').get_by_text('记录关键帧',exact=True).is_disabled();page.keyboard.press('Escape')
 print('PASS 演出台空白右键添加、卡片上场/复制/撤销/编辑、画面右键打点、锁定保护',flush=True)
 page.locator('#modeSwitch [data-mode=pro]').click();page.wait_for_timeout(100)
 if page.locator('.nd-foot [data-r="1"]').is_visible():page.locator('.nd-foot [data-r="1"]').click()
 checks=0
 for skin in ['echo','macos','studio']:
  page.evaluate('s=>MW.Skin.use(s,{save:false})',skin)
  assert page.evaluate("async()=> (await document.fonts.load('28px \"Source Han Sans CN\"')).some(f=>f.status==='loaded')"),skin
  for theme in ['light','dark']:
   page.evaluate('s=>MW.Skin.setTheme(s)',theme)
   for width,height in [(900,560),(1440,900),(2048,1152)]:
    page.set_viewport_size({'width':width,'height':height})
    for view in ['script','timeline','stage']:
     if page.evaluate('document.body.dataset.focus')=='stage':page.keyboard.press('Escape')
     page.locator(f'[data-pro={view}]').click();page.evaluate('MW.setStageZoom(1)');page.wait_for_timeout(80)
     check=page.evaluate('''()=>{const f=document.querySelector('#stageFrame').getBoundingClientRect(),s=document.querySelector('#stageShell').getBoundingClientRect();return {f:{x:f.x,y:f.y,right:f.right,bottom:f.bottom,width:f.width,height:f.height},s:{x:s.x,y:s.y,right:s.right,bottom:s.bottom,width:s.width,height:s.height}}}''')
     f,s=check['f'],check['s'];assert s['x']>=f['x']-1 and s['right']<=f['right']+1 and s['y']>=f['y']-1 and s['bottom']<=f['bottom']+1,(skin,theme,width,view,check)
     assert s['height']>0 and abs(s['width']/s['height']-16/9)<.02,check
     canvas_box=page.locator('#stageCanvas').bounding_box()
     assert abs(canvas_box['width']-canvas_box['height']*16/9)<.05,('绘制平面宽高比',skin,theme,width,view,canvas_box)
     if view!='stage':
      page.evaluate('MW.setStageZoom(2.2)');page.wait_for_timeout(45)
      outside=page.evaluate('''()=>{const f=document.querySelector('#stageFrame').getBoundingClientRect();return [[f.right+2,f.y+f.height/2],[f.x+f.width/2,f.bottom+2]].filter(([x,y])=>x<innerWidth&&y<innerHeight).some(([x,y])=>document.elementFromPoint(x,y)?.closest('#stageShell'))}''')
      assert not outside,(skin,theme,width,view,'缩放越界')
     checks+=1
 if page.evaluate('document.body.dataset.focus')=='stage':page.keyboard.press('Escape')
 page.evaluate("MW.Skin.use('echo',{save:false});MW.Skin.setTheme('light');MW.setStageZoom(1)")
 page.set_viewport_size({'width':1440,'height':900});page.locator('[data-pro=script]').click();page.wait_for_timeout(150)
 if os.getenv('MW_SHOTS'):page.screenshot(path=str(TMP/'coordinates-preview.jpg'),quality=85)
 assert not errors,errors
 print('PASS',checks,'组皮肤/主题/窗口/视图边界及220%缩放裁切，无JS异常',flush=True)
with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
url=f'http://127.0.0.1:{port}/'
with tempfile.TemporaryDirectory(prefix='coordinates-',dir=TMP) as projects:
 proc=subprocess.Popen([str(SERVER),'--port',str(port),'--frontend',str(FRONT),'--projects',projects],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
 try:
  for _ in range(100):
   try:urlopen(url,timeout=1).close();break
   except OSError:time.sleep(.1)
  with sync_playwright() as pw:
   browser=pw.chromium.launch(channel='msedge',headless=True)
   for factor in [1,1.25,2]:
    page=browser.new_page(viewport={'width':1440,'height':900},device_scale_factor=factor)
    try:run(page,url)
    except Exception:
     page.screenshot(path=str(TMP/'coordinates-failure.jpg'),quality=85);print('FAIL DPR',factor,page.locator('body').inner_text()[:600],flush=True);raise
    finally:page.close()
    print('PASS DPR',factor,flush=True)
   browser.close()
 finally:proc.terminate();proc.wait(timeout=10)