# -*- coding: utf-8 -*-
"""回声旧工程气泡/文字坐标与换行、DynamicBubble 撑开、媒体预览裁剪、右键整句预览尺寸回归。

覆盖：
1. 自定义字体（hhea 上伸部与 Canvas win 度量不同）按回声 SDL_ttf/FreeType 基线排字：
   行顶=mt_pos/ht_pos，基线=行顶+字体文件上伸部，与 line_distance 无关；
2. 回声 Text/RichText 换行：行首标点回上一行、行尾开括号移下一行、^ 手动行不折行、RichText 只按字符数；
3. 图片泡按 int(原图*scale) 缩放，文字按绝对像素落位并裁剪在缩放底图表面内；
4. DynamicBubble 按缩放后底图坐标九宫撑开、文本/头文本位置与 Echo 一致；素材页预览同尺寸同裁剪；
5. 右键整句预览浮层尺寸放大到适中（画布 512x288，浮层 440~600px 宽），effect=all 整句预览帧不再推到句尾。
"""
import os, shutil, socket, struct, subprocess, sys, time, zlib
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend  # noqa: E402

SERVER = Path(os.environ['MW_TEST_SERVER']) if os.getenv('MW_TEST_SERVER') else Path(default_server(ROOT))
FRONT = Path(os.environ['MW_TEST_FRONTEND']) if os.getenv('MW_TEST_FRONTEND') else Path(default_frontend(ROOT))

FIXTURE_FONT = ROOT / 'tools' / 'fixtures' / 'ascent-test.ttf'
CHARS = "Name\tSubtype\tAnimation\tBubble\tSpeechRate\tPitchRate\n甲\tdefault\tNA\t{} \t0\t0"


def png_rgb(path, w, h, pixel):
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        for x in range(w):
            raw.extend(pixel(x, y))
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    body = (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(bytes(raw), 6))
            + chunk(b'IEND', b''))
    Path(path).write_bytes(body)


def prepare_fixtures(d):
    shutil.copy2(FIXTURE_FONT, d / 'ascent-test.ttf')
    png_rgb(d / 'clip.png', 400, 200, lambda x, y: (32, 32, 32))
    def band(x, y):
        return (255, 0, 0) if x < 66 else ((0, 255, 0) if x < 133 else (0, 0, 255))
    png_rgb(d / 'dyn.png', 200, 100, band)


def start_server(projects):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen(
        [str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', str(projects)],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
    )
    base = f'http://127.0.0.1:{port}'
    for _ in range(150):
        try:
            with urlopen(base + '/api/health', timeout=1) as r:
                if r.status == 200:
                    return proc, base
        except OSError:
            time.sleep(.1)
    proc.kill()
    raise RuntimeError('测试服务未就绪')


def open_doc(page, rgl, media, bubble_name):
    page.evaluate("""async ({rgl,media,chars})=>{
      try{MW.Dialogs?.close?.();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      d.rgl=rgl; d.media=media; d.chars=chars; d.overrides.lines={};
      await MW.api.save('bubble_parity', MW.S.doc);
      const r=await MW.api.load('bubble_parity');
      await MW.replaceProject(()=>Promise.resolve(r));
    }""", {'rgl': rgl, 'media': media, 'chars': CHARS.replace('{} ', bubble_name)})
    page.wait_for_function("()=>!!MW.S.tl && !MW.S.ui.compileBusy", timeout=12000)


def wait_font(page):
    page.evaluate("()=>{MW.Stage.fontFamily('ascent-test.ttf');}")
    page.wait_for_function("()=>MW.Stage.fontFamily('ascent-test.ttf').startsWith('\"mwFont')", timeout=15000)
    page.evaluate("async()=>{await document.fonts.ready;}")


def wait_images(page, keys):
    page.evaluate("keys=>{for(const k of keys) MW.Stage.compositeTools.getImage(k);}", keys)
    page.wait_for_function("keys=>keys.every(k=>{const r=MW.Stage.compositeTools.getImage(k);return !!(r&&(r.ready||r.error));})", arg=keys, timeout=15000)


BOX_JS = """
function inkBox(canvas, pred){
  const d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
  let l=canvas.width,t=canvas.height,r=-1,b=-1,n=0;
  for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
    const k=(y*canvas.width+x)*4;
    if(pred(d[k],d[k+1],d[k+2],d[k+3])){if(x<l)l=x;if(x>r)r=x;if(y<t)t=y;if(y>b)b=y;n++;}
  }
  return n?[l,t,r,b,n]:null;
}
function closeBox(a,b,eps){return !!a&&!!b&&Math.abs(a[0]-b[0])<=eps&&Math.abs(a[1]-b[1])<=eps&&Math.abs(a[2]-b[2])<=eps&&Math.abs(a[3]-b[3])<=eps;}
"""


def test_baseline(page):
    media = "\n".join([
        "主文本 = Text(fontfile='ascent-test.ttf',fontsize=40,line_limit=10,color=(255,0,0,255))",
        "头文本 = Text(fontfile='ascent-test.ttf',fontsize=30,line_limit=10,color=(0,255,0,255))",
        "气泡 = Bubble(filepath='clip.png',scale=1.0,Main_Text=$主文本,Header_Text=$头文本,pos=(50,50),mt_pos=(30,40),ht_pos=(10,10),line_distance=1.5,line_num_est=3)",
    ])
    open_doc(page, "<background>:white\n[甲]:周", media, '气泡')
    wait_font(page)
    wait_images(page, ['clip.png'])
    page.wait_for_timeout(250)
    res = page.evaluate("async () => {"+BOX_JS+"""

      const fam=MW.Stage.fontFamily('ascent-test.ttf');
      const buf=await (await fetch(MW.assetURL('ascent-test.ttf'))).arrayBuffer();
      const m=MW.FontMetrics.parse(buf);
      const asc40=MW.FontMetrics.ascentPx(m,40), asc30=MW.FontMetrics.ascentPx(m,30);
      const red=(r,g,b)=>r>150&&g<90&&b<90, green=(r,g,b)=>g>150&&r<90&&b<90;
      const tl=MW.S.tl;
      const seg=tl.segments.find(s=>(s.scene?.bubbles||[]).length&&s.frames>0);
      const dst=document.createElement('canvas'); dst.width=1920; dst.height=1080;
      MW.Stage.proof(dst, MW.S.doc, tl, seg.start+10);
      const proofRed=inkBox(dst, red), proofGreen=inkBox(dst, green);
      function ref(text,size,x,base,pred,color){
        const c=document.createElement('canvas'); c.width=1920; c.height=1080; const g=c.getContext('2d');
        g.fillStyle='#202020'; g.fillRect(0,0,1920,1080);
        g.font='400 '+size+'px '+fam; g.textBaseline='alphabetic'; g.fillStyle=color; g.fillText(text,x,base);
        return inkBox(c,pred);
      }
      const refRed=ref('周',40,80,90+asc40,red,'#ff0000');
      const refGreen=ref('甲',30,60,60+asc30,green,'#00ff00');
      // line_distance 只改变行距，不能改变首行基线
      const tl2=structuredClone(tl);
      const seg2=tl2.segments.find(s=>s.line===seg.line);
      seg2.scene.bubbles[0].lineDistance=2.5;
      const dst2=document.createElement('canvas'); dst2.width=1920; dst2.height=1080;
      MW.Stage.proof(dst2, MW.S.doc, tl2, seg2.start+10);
      const proofRed2=inkBox(dst2, red);
      return {ascent:m&&m.ascent, descent:m&&m.descent, asc40, asc30, proofRed, refRed, proofGreen, refGreen, proofRed2,
        okRed:closeBox(proofRed,refRed,1), okGreen:closeBox(proofGreen,refGreen,1),
        okLd:!!proofRed&&!!proofRed2&&Math.abs(proofRed[1]-proofRed2[1])<=1};
    }""")
    assert abs(res['ascent'] - 0.88) < 1e-6 and res['asc40'] == 36 and res['asc30'] == 27, res
    assert res['okRed'] and res['okGreen'], res
    assert res['okLd'], res
    print('PASS 自定义字体回声基线：行顶对齐 mt_pos/ht_pos + hhea 上伸部，与 line_distance 无关', res['proofRed'], res['proofRed2'], flush=True)

    # 素材页预览：缩放后底图尺寸 + 同基线 + 裁剪容器
    page.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({kind:'media',type:'Bubble'});}")
    page.locator('#echoNormal :text-is("气泡"):visible').first.click()
    page.wait_for_function("()=>{const w=document.querySelector('#cvInner .cv-bubble-preview');return w&&w.style.width==='400px'&&w.style.height==='200px';}", timeout=8000)
    prev = page.evaluate("""()=>{
      const w=document.querySelector('#cvInner .cv-bubble-preview'), m=w.querySelector('.cv-bubble-text[data-slot="main"]');
      const img=w.querySelector('img'); const cv=m.querySelector('canvas');
      return {wrapStyle:w.getAttribute('style'), overflow:getComputedStyle(w).overflow,
        mainLeft:m.style.left, mainTop:m.style.top, imgStyle:img?.getAttribute('style'), hasCanvas:!!cv,
        clip:getComputedStyle(m).overflow};
    }""")
    assert prev['overflow'] == 'hidden' and prev['mainLeft'] == '30px' and prev['mainTop'] == '40px', prev
    assert 'width:400px;height:200px' in (prev['imgStyle'] or ''), prev
    assert prev['hasCanvas'], prev
    print('PASS 素材页气泡预览：缩放底图 400×200、文字层同坐标、容器裁剪', prev, flush=True)


def test_wrap(page):
    media = "\n".join([
        "测试字 = Text(fontsize=40,line_limit=10,color=(255,0,0,255))",
        "富文本 = RichText(fontsize=40,line_limit=4,color=(255,0,0,255))",
        "气泡 = Bubble(filepath='empty',Main_Text=$测试字,Header_Text=None,pos=(0,0),mt_pos=(100,100),line_distance=1.5,line_num_est=4)",
        "气泡_富 = Bubble(filepath='empty',Main_Text=$富文本,Header_Text=None,pos=(0,0),mt_pos=(100,100),line_distance=1.5,line_num_est=4)",
    ])
    chars = "Name\tSubtype\tAnimation\tBubble\tSpeechRate\tPitchRate\n甲\tdefault\tNA\t气泡 \t0\t0\n乙\tdefault\tNA\t气泡_富\t0\t0"
    rgl = "<background>:white\n[甲]:一二三四五六七八九十。\n[乙]:abcd，ef"
    open_doc_manual(page, rgl, media, chars)
    rows = page.evaluate("() => {"+BOX_JS+"""

      const tl=MW.S.tl;
      function rowsFor(line,color){
        const seg=tl.segments.find(s=>s.line===line&&s.frames>0);
        const b=seg.scene.bubbles[0];
        const dst=document.createElement('canvas'); dst.width=1920; dst.height=1080;
        const proto=CanvasRenderingContext2D.prototype, orig=proto.fillText, map=new Map();
        proto.fillText=function(t,x,y,...rest){
          const p=this.getTransform().transformPoint({x,y});
          if(p.y>50&&p.x>50){
            const k=Math.round(p.y*100)/100; map.set(k,(map.get(k)||'')+t);
          }
          return orig.call(this,t,x,y,...rest);
        };
        try{MW.Stage.proof(dst, MW.S.doc, tl, seg.start+10);}finally{proto.fillText=orig;}
        return {rows:[...map.entries()].sort((a,b)=>a[0]-b[0]).map(e=>e[1]), lineCount:MW.Stage.bubbleText(b).lineCount, text:b.text, isRich:!!b.isRichText};
      }
      const a=rowsFor(2), b=rowsFor(3);
      // 右键整句预览 + effect=all 帧
      const seg=MW.S.tl.segments.find(s=>s.line===2&&s.frames>0);
      const bub=seg.scene.bubbles[0];
      const old={effect:bub.effect,effectFrames:bub.effectFrames};
      bub.effect='all'; bub.effectFrames=5;
      const info=MW.Stage.resolveLineFrame(2);
      bub.effect=old.effect; bub.effectFrames=old.effectFrames;
      return {a,b, info:{frame:info.frame,start:info.start,end:seg.end,line:seg.line}};
    }""")
    assert rows['a']['rows'] == ['一二三四五六七八九十。'], rows
    assert rows['b']['rows'] == ['abcd', '，ef'], rows
    assert rows['b']['isRich'] is True, rows
    print('PASS 回声换行：行首句号回上一行不产生孤行；RichText 仅按字符数（4+3）', rows['a']['rows'], rows['b']['rows'], flush=True)

    # 行尾开括号移到下一行；^ 手动换行不自动折行
    rgl2 = "<background>:white\n[甲]:一二三四五六七八九（十\n[甲]:^一二三四五六七八九十十一"
    open_doc_manual(page, rgl2, media, "Name\tSubtype\tAnimation\tBubble\tSpeechRate\tPitchRate\n甲\tdefault\tNA\t气泡\t0\t0")
    rows2 = page.evaluate("""()=>{
      const tl=MW.S.tl;
      function rowsFor(line){
        const seg=tl.segments.find(s=>s.line===line&&s.frames>0);
        const b=seg.scene.bubbles[0];
        const dst=document.createElement('canvas'); dst.width=1920; dst.height=1080;
        const proto=CanvasRenderingContext2D.prototype, orig=proto.fillText, map=new Map();
        proto.fillText=function(t,x,y,...rest){
          const p=this.getTransform().transformPoint({x,y});
          if(p.y>50&&p.x>50){
            const k=Math.round(p.y*100)/100; map.set(k,(map.get(k)||'')+t);
          }
          return orig.call(this,t,x,y,...rest);
        };
        try{MW.Stage.proof(dst, MW.S.doc, tl, seg.start+10);}finally{proto.fillText=orig;}
        return {rows:[...map.entries()].sort((a,b)=>a[0]-b[0]).map(e=>e[1]), lineCount:MW.Stage.bubbleText(b).lineCount, text:b.text};
      }
      return {bracket:rowsFor(2), manual:rowsFor(3)};
    }""")
    assert rows2['bracket']['rows'] == ['一二三四五六七八九', '（十'], rows2
    assert rows2['manual']['lineCount'] == 1 and ''.join(rows2['manual']['rows']) == '一二三四五六七八九十十一', rows2
    print('PASS 回声换行：行尾开括号移到下一行；^ 手动行不自动折行', rows2['bracket']['rows'], rows2['manual']['rows'], flush=True)

    # 右键整句预览浮层尺寸 + effect=all 预览帧
    popup = page.evaluate("""()=>{
      const seg=MW.S.tl.segments.find(s=>s.line===2&&s.frames>0);
      const bub=seg.scene.bubbles[0];
      const old={effect:bub.effect,effectFrames:bub.effectFrames};
      bub.effect='all'; bub.effectFrames=5;
      const info=MW.Stage.resolveLineFrame(2);
      bub.effect=old.effect; bub.effectFrames=old.effectFrames;
      MW.Stage.showLinePreview(2,{pinned:true});
      const box=document.querySelector('#rglLinePreview'), cv=box.querySelector('canvas.lp-canvas');
      const br=box.getBoundingClientRect(), cr=cv.getBoundingClientRect();
      const out={frame:info.frame,start:info.start,end:seg.end,canvas:[cv.width,cv.height],
        boxW:br.width, boxH:br.height, canvasRatio:cr.width/cr.height, vw:innerWidth, hidden:box.hidden};
      MW.Stage.hideLinePreview();
      return out;
    }""")
    assert 440 <= popup['boxW'] <= 600 and popup['boxW'] <= popup['vw'] * 0.92 + 1, popup
    assert popup['canvas'] == [512, 288] and abs(popup['canvasRatio'] - 16 / 9) < 0.03 and popup['hidden'] is False, popup
    assert popup['frame'] <= popup['start'] + 30 and popup['frame'] < popup['end'] - 2, popup
    print('PASS 右键整句预览：浮层 560px/画布 512×288（16:9）；effect=all 整句帧不推到句尾', popup, flush=True)


def open_doc_manual(page, rgl, media, chars):
    page.evaluate("""async ({rgl,media,chars})=>{
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      d.rgl=rgl; d.media=media; d.chars=chars; d.overrides.lines={};
      await MW.api.save('bubble_parity', MW.S.doc);
      const r=await MW.api.load('bubble_parity');
      await MW.replaceProject(()=>Promise.resolve(r));
    }""", {'rgl': rgl, 'media': media, 'chars': chars})
    page.wait_for_function("()=>!!MW.S.tl && !MW.S.ui.compileBusy", timeout=12000)


def test_clip(page):
    media = "\n".join([
        "主文本 = Text(fontfile='ascent-test.ttf',fontsize=40,line_limit=10,color=(255,0,0,255))",
        "裁切泡 = Bubble(filepath='clip.png',scale=0.5,Main_Text=$主文本,Header_Text=None,pos=(100,100),mt_pos=(180,80),line_distance=1.5,line_num_est=1)",
    ])
    open_doc_manual(page, "<background>:white\n[甲]:测试", media,
                     "Name\tSubtype\tAnimation\tBubble\tSpeechRate\tPitchRate\n甲\tdefault\tNA\t裁切泡\t0\t0")
    wait_font(page)
    wait_images(page, ['clip.png'])
    page.wait_for_timeout(250)
    res = page.evaluate("() => {"+BOX_JS+"""

      const tl=MW.S.tl, seg=tl.segments.find(s=>(s.scene?.bubbles||[]).length&&s.frames>0);
      const b=seg.scene.bubbles[0];
      const dst=document.createElement('canvas'); dst.width=1920; dst.height=1080;
      MW.Stage.proof(dst, MW.S.doc, tl, seg.start+10);
      const box=inkBox(dst,(r,g,b)=>r>150&&g<90&&b<90);
      const fixed=MW.FrameLayout.bubbles(seg,[b],[],[])[0];
      return {box, fixed:[fixed.x,fixed.y,fixed.w,fixed.h]};
    }""")
    assert res['fixed'] == [100, 100, 200, 100], res
    box = res['box']
    assert box and box[0] >= 270 and box[2] <= 300 and box[3] <= 200, res
    page.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({kind:'media',type:'Bubble'});}")
    page.locator('#echoNormal :text-is("裁切泡"):visible').first.click()
    page.wait_for_function("()=>{const w=document.querySelector('#cvInner .cv-bubble-preview');return w&&w.style.width==='200px'&&w.style.height==='100px';}", timeout=8000)
    prev = page.evaluate("""()=>{
      const w=document.querySelector('#cvInner .cv-bubble-preview'), m=w.querySelector('.cv-bubble-text[data-slot="main"]'), img=w.querySelector('img');
      return {overflow:getComputedStyle(w).overflow, left:m.style.left, top:m.style.top, imgStyle:img?.getAttribute('style')};
    }""")
    assert prev['overflow'] == 'hidden' and prev['left'] == '180px' and prev['top'] == '80px', prev
    assert 'width:200px;height:100px' in (prev['imgStyle'] or ''), prev
    print('PASS 图片气泡 scale=0.5：底图 200×100、文字保持绝对像素并裁剪在底图内', res, flush=True)


def test_dynamic(page):
    media = "\n".join([
        "主文本 = Text(fontfile='ascent-test.ttf',fontsize=40,line_limit=20,color=(0,0,0,255))",
        "头文本 = Text(fontfile='ascent-test.ttf',fontsize=30,line_limit=10,color=(255,255,0,255))",
        "动态 = DynamicBubble(filepath='dyn.png',scale=1.5,Main_Text=$主文本,Header_Text=$头文本,pos=(100,100),mt_pos=(100,50),mt_end=(200,90),ht_pos=(250,120),ht_target='Name',line_distance=1.5)",
    ])
    open_doc_manual(page, "<background>:white\n[甲]:周", media,
                     "Name\tSubtype\tAnimation\tBubble\tSpeechRate\tPitchRate\n甲\tdefault\tNA\t动态\t0\t0")
    wait_font(page)
    wait_images(page, ['dyn.png'])
    page.wait_for_timeout(250)
    res = page.evaluate("async () => {"+BOX_JS+"""

      const NL=String.fromCharCode(10);
      const fam=MW.Stage.fontFamily('ascent-test.ttf');
      const buf=await (await fetch(MW.assetURL('ascent-test.ttf'))).arrayBuffer();
      const m=MW.FontMetrics.parse(buf);
      const asc40=MW.FontMetrics.ascentPx(m,40), asc30=MW.FontMetrics.ascentPx(m,30);
      const g=document.createElement('canvas').getContext('2d'); g.font='400 40px '+fam;
      const xlim=Math.ceil(Math.max(1,g.measureText('周').width)), ylim=40;
      const W=xlim+100+100, H=ylim+50+60;
      function render(tl,line){
        const seg=tl.segments.find(s=>s.line===line&&s.frames>0);
        const dst=document.createElement('canvas'); dst.width=1920; dst.height=1080;
        MW.Stage.proof(dst, MW.S.doc, tl, seg.start+10);
        return dst;
      }
      const tl=MW.S.tl;
      const dst=render(tl,2);
      const ctx=dst.getContext('2d');
      const px=(x,y)=>{const d=ctx.getImageData(x,y,1,1).data;return [d[0],d[1],d[2]];};
      const noWhite=(r,g,b)=>!(r>=250&&g>=250&&b>=250);
      const bbox=inkBox(dst,noWhite);
      const black=(r,g,b)=>r<60&&g<60&&b<60, yellow=(r,g,b)=>r>180&&g>180&&b<80;
      const red=inkBox(dst,black);
      const green=inkBox(dst,yellow);
      const hx=250>200?250-200+100+xlim:250, hy=120>90?120-90+50+ylim:120;
      function ref(text,size,x,base,pred,color){
        const c=document.createElement('canvas'); c.width=1920; c.height=1080; const gg=c.getContext('2d');
        gg.fillStyle='#fff'; gg.fillRect(0,0,1920,1080);
        gg.font='400 '+size+'px '+fam; gg.textBaseline='alphabetic'; gg.fillStyle=color; gg.fillText(text,x,base);
        return inkBox(c,pred);
      }
      const refRed=ref('周',40,200,150+asc40,black,'#000000');
      const refGreen=ref('甲',30,100+hx,100+hy+asc30,yellow,'#ffff00');
      // fit_axis=vertical：宽度固定为缩放底图宽 300；两行文本高度撑开
      const tv=structuredClone(tl); const sv=tv.segments.find(s=>s.line===2);
      const bv=sv.scene.bubbles[0]; bv.fitAxis='vertical'; bv.text='周'+NL+'周'; bv.spans=[{text:'周'+NL+'周'}];
      const boxV=inkBox(render(tv,2),noWhite);
      // fit_axis=horizontal：高度固定为缩放底图高 150；两行变宽
      const th=structuredClone(tl); const sh=th.segments.find(s=>s.line===2);
      const bh=sh.scene.bubbles[0]; bh.fitAxis='horizontal'; bh.text='周'+NL+'周'; bh.spans=[{text:'周'+NL+'周'}];
      const boxH=inkBox(render(th,2),noWhite);
      return {xlim, ylim, W, H, bbox, red, green, refRed, refGreen, hx, hy,
        okRed:closeBox(red,refRed,1), okGreen:closeBox(green,refGreen,1),
        pixels:{left:px(150,120), mid:px(100+100+Math.floor(xlim/2),170), right:px(100+W-20,180),
          outR:px(100+W+5,150), outB:px(150,100+H+5)},
        boxV, boxH};
    }""")

    assert res['bbox'] and res['bbox'][0] == 100 and res['bbox'][1] == 100, res
    assert abs(res['bbox'][2] - (100 + res['W'])) <= 1 and abs(res['bbox'][3] - (100 + res['H'])) <= 1, res
    assert res['okRed'] and res['okGreen'], res
    assert res['pixels']['left'] == [255, 0, 0] and res['pixels']['mid'] == [0, 255, 0] and res['pixels']['right'] == [0, 0, 255], res
    assert res['pixels']['outR'] == [255, 255, 255] and res['pixels']['outB'] == [255, 255, 255], res
    # fit_axis=vertical 宽固定 300；horizontal 两行高固定 150（自由两行高 50+60+40+60=210? W 按行宽 140?）
    vb = res['boxV']
    hb = res['boxH']
    assert vb and abs((vb[2] - vb[0] + 1) - 300) <= 1, res
    assert hb and abs((hb[3] - hb[1] + 1) - 150) <= 1, res
    print('PASS DynamicBubble 舞台：缩放底图坐标九宫撑开、主文本/头文本位置、fit_axis 固定轴', res['W'], res['H'], res['bbox'], flush=True)

    # 素材页动态泡预览：同一套九宫撑开尺寸 + 头文本顺移 + 裁剪
    page.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({kind:'media',type:'Bubble'});}")
    page.locator('#echoNormal :text-is("动态"):visible').first.click()
    page.wait_for_function("()=>!!document.querySelector('#cvInner .cv-bubble-preview.cv-bubble-dyn canvas.cv-dyn-bg')", timeout=8000)
    prev = page.evaluate("""()=>{
      const w=document.querySelector('#cvInner .cv-bubble-preview.cv-bubble-dyn');
      const cv=w.querySelector('canvas.cv-dyn-bg');
      const main=w.querySelector('.cv-bubble-text[data-slot="main"]'), hdr=w.querySelector('.cv-bubble-text[data-slot="0"]');
      const cctx=cv.getContext('2d');
      const px=(x,y)=>{const d=cctx.getImageData(x,y,1,1).data;return [d[0],d[1],d[2],d[3]];};
      return {style:w.getAttribute('style'), overflow:getComputedStyle(w).overflow,
        mainLeft:main?.style.left, mainTop:main?.style.top, hdrLeft:hdr?.style.left, hdrTop:hdr?.style.top,
        cv:[cv.width,cv.height], p1:px(50,20), p2:px(500,20), p3:px(cv.width-20,20)};
    }""")
    # 样本：line_num_est=4 → 3 行（20/13/6 字）；xlim=20*40=800，ylim=2*60+40=160 → W=1000,H=270；头文本 hx=250-200+100+800=950,hy=120-90+50+160=240
    assert prev['overflow'] == 'hidden' and prev['style'] == 'width:1000px;height:270px', prev
    assert prev['cv'] == [1000, 270] and prev['mainLeft'] == '100px' and prev['mainTop'] == '50px', prev
    assert prev['hdrLeft'] == '950px' and prev['hdrTop'] == '240px', prev
    assert prev['p1'][:3] == [255, 0, 0] and prev['p2'][:3] == [0, 255, 0] and prev['p3'][:3] == [0, 0, 255], prev
    print('PASS DynamicBubble 素材预览：九宫撑开 1000×270、头文本随拉伸区顺移、裁剪一致', prev['style'], prev['hdrLeft'], prev['hdrTop'], flush=True)


def main():
    fixture = TMP / 'bubble_echo_fixture'
    if fixture.exists():
        shutil.rmtree(fixture)
    fixture.mkdir(parents=True)
    prepare_fixtures(fixture)
    proc, base = start_server(fixture)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel='msedge', headless=True)
            page = browser.new_page(viewport={'width': 1440, 'height': 900})
            errs = []
            page.on('pageerror', lambda e: errs.append(str(e)))
            page.goto(base + '/?mode=pro', wait_until='networkidle')
            page.wait_for_function('window.MW && MW.Rules && MW.Rules.ready', timeout=20000)
            test_baseline(page)
            test_wrap(page)
            test_clip(page)
            test_dynamic(page)
            assert not errs, errs[:5]
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
    print('bubble echo parity: all passed', flush=True)


if __name__ == '__main__':
    main()
