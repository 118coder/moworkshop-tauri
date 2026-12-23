# Real browser regression for shared rules, text appearance and input alignment.
import json,os,socket,subprocess,sys,tempfile,time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(Path(__file__).resolve().parent))
from release_paths import default_server,default_frontend
SERVER=default_server(ROOT)
FRONT=default_frontend(ROOT)
OUT=Path(os.getenv('MW_TEST_OUT',ROOT/'交接文档'/'验收截图-20261217-Rust统一规则与富文本'))
OUT.mkdir(parents=True,exist_ok=True)
(ROOT/'.build-tmp').mkdir(exist_ok=True)
with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
url=f'http://127.0.0.1:{port}'
with tempfile.TemporaryDirectory(prefix='richtext-rules-',dir=ROOT/'.build-tmp') as temp:
 proc=subprocess.Popen([str(SERVER),'--port',str(port),'--frontend',str(FRONT),'--projects',temp],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
 try:
  for _ in range(150):
   try:urlopen(url,timeout=1).close();break
   except OSError:time.sleep(.1)
  subprocess.run(['node',str(ROOT/'tools/test_kernel_rules.mjs')],env=dict(os.environ,MW_RULES_URL=url),check=True)
  with sync_playwright() as pw:
   browser=pw.chromium.launch(channel='msedge',headless=True)
   page=browser.new_page(viewport={'width':1600,'height':1000})
   errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   page.add_init_script("window.__rtErrs=[];addEventListener('error',e=>window.__rtErrs.push('err:'+String(e.message||e.error)));addEventListener('unhandledrejection',e=>window.__rtErrs.push('rej:'+String(e.reason)));")
   page.goto(url,wait_until='networkidle')
   page.wait_for_function('window.MW?.Rules?.ready && (MW.Home?.active || MW.S.ready)')
   assert page.evaluate('MW.Home.active'), '启动应进入最近工程首页'
   page.evaluate('async()=>{await MW.replaceProject(()=>MW.api.sample());MW.S.view.quality="full";}')
   result=page.evaluate(r'''async()=>{
    MW.S.doc.media+="\nStrokeCheck = StrokeText(fontsize=60,line_limit=12,color=(255,255,255,255),edge_color=(0,0,0,255),edge_width=3,projection='C')\nRichCheck = RichText(fontsize=42,line_limit=20,color=(255,255,255,255))\nStrokeBubble = Bubble(filepath='empty',Main_Text='$StrokeCheck',Header_Text='$StrokeCheck',pos=(300,180),mt_pos=(32,90),ht_pos=(32,0),line_num_est=4)\n";
    MW.S.doc.rgl='<background>:white\n<bubble>:StrokeBubble("名字","[b]粗[/b][i]斜[/i][u]线[/u][x]删[/x][fg:#ff0000]红[/fg][bg:#009900]底[/bg][fs:80]大[/fs]")\n[KP]:等待';
    await MW.compileNow();const segment=MW.S.tl.segments.find(s=>s.scene.bubbles.length),b=segment.scene.bubbles[0];
    if(b.textStyle?.strokeWidth!==3||b.headers[0]?.textStyle?.strokeWidth!==3)throw Error('描边未传入编译产物');
    const proto=CanvasRenderingContext2D.prototype,fill=proto.fillText,stroke=proto.strokeText;
    const traces=[],strokes=[];
    try{
     proto.fillText=function(text,x,y,...args){traces.push({text,font:this.font,shadow:this.shadowColor,fill:this.fillStyle,y});return fill.call(this,text,x,y,...args);};
     proto.strokeText=function(text,x,y,...args){strokes.push({text,width:this.lineWidth,color:this.strokeStyle});return stroke.call(this,text,x,y,...args);};
     const c=document.createElement('canvas');c.width=1920;c.height=1080;MW.Stage.proof(c,MW.S.doc,MW.S.tl,segment.start);
    }finally{proto.fillText=fill;proto.strokeText=stroke;}
    if(!strokes.some(t=>t.text==='名')||!strokes.some(t=>t.text==='粗'))throw Error('标题或正文未绘制描边');
    if(!traces.some(t=>t.text==='斜'&&t.font.includes('italic')))throw Error('斜体未绘制');
    if(!traces.some(t=>t.text==='大'&&t.font.includes('80px')))throw Error('富文本字号未生效');
    const sample=MW.Stage.textSample({type:'StrokeText',args:{fontsize:60,color:[255,255,255,255],edge_color:[0,0,0,255],edge_width:3}},'描边 Aa');
    const plain=MW.Stage.textSample({type:'StrokeText',args:{fontsize:60,color:[255,255,255,255],edge_color:[0,0,0,255],edge_width:0}},'描边 Aa');
    async function black(s){const img=new Image();img.src=s.url;await img.decode();const c=document.createElement('canvas');c.width=s.width;c.height=s.height;const g=c.getContext('2d');g.drawImage(img,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let count=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>30&&d[i]<64&&d[i+1]<64&&d[i+2]<64)count++;return count;}
    const blackStroke=await black(sample),blackPlain=await black(plain);if(blackStroke<100||blackPlain!==0)throw Error('描边像素验证失败');
    return {style:b.textStyle,header:b.headers[0].textStyle,traces,strokes,blackStroke,blackPlain};
   }''')
   features=page.evaluate(r"""()=>{
    const p=CanvasRenderingContext2D.prototype,original={};const texts=[],rects=[],lines=[];
    for(const key of ['fillText','fillRect','stroke','strokeText'])original[key]=p[key];
    try{
     p.fillText=function(text,x,y,...a){texts.push({text,x,y,font:this.font,color:this.fillStyle,blur:this.shadowBlur,dx:this.shadowOffsetX,dy:this.shadowOffsetY});return original.fillText.call(this,text,x,y,...a);};
     p.fillRect=function(...a){rects.push({color:this.fillStyle,args:a});return original.fillRect.apply(this,a);};
     p.stroke=function(...a){lines.push({color:this.strokeStyle,width:this.lineWidth});return original.stroke.apply(this,a);};
     const strokes=[];p.strokeText=function(text,x,y,...a){strokes.push({text,x,y});return original.strokeText.call(this,text,x,y,...a);};
     MW.Stage.textSample({type:'RichText',args:{fontsize:36,line_limit:40,color:[255,255,255,255],edge_color:[0,0,0,255],edge_width:3,projection:'SW'}},'[b]B[/b][i]I[/i][u]U[/u][x]S[/x][fg:#ff0000]R[/fg][bg:#00ff00]G[/bg][fs:80]L[/fs][b][i][fg:#ff0000]Z[a]D\nN');
     const one=t=>texts.find(x=>x.text===t),check=(v,m)=>{if(!v)throw Error(m);};
     check(/^(bold|700)\b/.test(one('B').font),'粗体');check(one('I').font.includes('italic'),'斜体');
     check(lines.length===2,'下划线和删除线');check(one('R').color==='#ff0000','文字颜色');check(rects.some(r=>r.color==='#00ff00'),'背景色');
     check(one('L').font.includes('80px'),'行内字号');check(!/^(bold|[5-9]00)\b/.test(one('D').font)&&!one('D').font.includes('italic')&&one('D').color!=='#ff0000','样式重置');
     check(one('N').y>one('D').y,'手动换行');check(texts.every(t=>t.blur===0&&t.dx===0&&t.dy===0),'文字意外投影');
     check(strokes.every(s=>Math.abs(s.x-one(s.text).x+3)<1e-8&&Math.abs(s.y-one(s.text).y-3)<1e-8),'描边投影方向');
     const count=strokes.length;MW.Stage.textSample({type:'RichText',args:{fontsize:36,edge_width:0}},'Q');check(strokes.length===count,'零描边仍绘制');
     return {texts,backgrounds:rects,decorations:lines,strokes,allPassed:true};
    }finally{for(const [key,value]of Object.entries(original))p[key]=value;}
   }""")
   page.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();}")
   # 通过真正的页签入口打开。无 id 的测试页签会在工程的异步载入完成时被折回首项。
   try:
    page.wait_for_function("""()=>[...document.querySelectorAll('#echoNormal [data-open="media-Text"]')].some(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0})""")
   except Exception:
    print('RICHTEXT_DEBUG', page.evaluate("""()=>({mode:MW.S.mode,home:MW.Home?.active,ready:!!MWEcho.state.ready,active:MWEcho.state.active,tabs:(MWEcho.state.tabs||[]).map(t=>t.id),rootHidden:document.querySelector('#echoNormal')?.hidden,echoText:(document.querySelector('#echoNormal')?.innerText||'').slice(0,160),errs:window.__rtErrs,pageErrors:window.__rtErrors||[],mediaCount:(MWEcho.state.media||[]).length,sel:MWEcho.state.sel&&MWEcho.state.sel.name})"""), flush=True)
    print('RICHTEXT_ERRORS', errors[:5], flush=True)
    raise
   page.locator('#echoNormal [data-open="media-Text"]:visible').first.click()
   page.wait_for_function("()=>MWEcho.state.active==='media-Text'")
   page.locator('#echoNormal :text-is("StrokeCheck"):visible').first.click()
   page.wait_for_timeout(150)
   card=page.locator('#echoNormal [data-font-card="StrokeCheck"]')
   assert card.count()==1,'字体卡片未复用实际文字绘制'
   card_black=card.evaluate('async img=>{await img.decode();const c=document.createElement("canvas");c.width=img.naturalWidth;c.height=img.naturalHeight;const g=c.getContext("2d");g.drawImage(img,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>30&&d[i]<64&&d[i+1]<64&&d[i+2]<64)n++;return n;}')
   assert card_black>100,card_black
   alignment=[]
   for skin in ['echo','macos','studio']:
    page.evaluate('(skin)=>MW.Skin.use(skin,{save:false})',skin)
    values=page.locator('#echoNormal .en-row .val').evaluate_all('(nodes)=>nodes.map(n=>({text:n.textContent,align:getComputedStyle(n).textAlign,justify:getComputedStyle(n).justifyContent}))')
    assert values and all(v['align']=='left' and v['justify'] in ('flex-start','flow-start','start') for v in values),(skin,values)
    assert page.locator('#cvInner .cv-demo-text img').count(), '字体预览没有使用共同 Canvas 绘制'
    alignment.append({'skin':skin,'fields':len(values),'allLeft':True})
   # 皮肤异步切换时偶尔会留下上一轮测试的空弹窗，先按正常交互关闭，再等待遮罩真正消失。
   stale_modal = page.locator('#modalRoot.open')
   if stale_modal.count():
    close_button = stale_modal.locator('[data-close]').first
    if close_button.count(): close_button.click()
    else: page.keyboard.press('Escape')
    page.wait_for_function("()=>!document.querySelector('#modalRoot.open')")
   page.locator('#echoNormal :text-is("RichCheck"):visible').first.click()
   assert page.locator('#echoNormal .en-row').filter(has_text='描边宽度').count()
   page.locator('#echoNormal :text-is("StrokeCheck"):visible').first.click()
   page.evaluate("MW.Skin.use('echo',{save:false});MW.Skin.setTheme('light')")
   page.screenshot(path=str(OUT/'字体描边与字段左对齐.png'))
   page.evaluate("async()=>{await MW.setMode('pro');MW.S.time=MW.S.tl.segments.find(s=>s.scene.bubbles.length).start;MW.Stage.draw();}")
   page.screenshot(path=str(OUT/'主舞台富文本描边.png'))
   assert not errors,errors
   # A stale frontend package must warn visibly via non-blocking diagnostic banner before a project is opened.
   page.route('**/api/rules',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'ok':True,'value':{'revision':'stale'}})))
   page.reload(wait_until='networkidle')
   page.locator('#wasmMismatchBanner').wait_for()
   assert page.locator('#wasmMismatchBanner').get_by_text('浏览器规则包',exact=False).count() and page.locator('#wasmMismatchBanner').get_by_text('版本不一致',exact=False).count()
   page.screenshot(path=str(OUT/'版本不一致保护.png'))
   browser.close()
   (OUT/'验收结果.json').write_text(json.dumps({'text':result,'features':features,'cardStrokePixels':card_black,'alignment':alignment,'errors':errors,'stalePackageBlocked':True},ensure_ascii=False,indent=2),encoding='utf-8')
   print('PASS rich-text body/header strokes, italic, inline size, actual stroke pixels, three skins left alignment and stale package guard')
 finally:proc.terminate();proc.wait(timeout=10)


