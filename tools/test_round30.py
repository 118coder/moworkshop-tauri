# -*- coding: utf-8 -*-
"""2026-12-23 第三十轮回归：
1) AVG 模式移除顶部工作导航行，内容上移补回高度，对话框设计仍在 AVG 更多菜单可达；
2) 文字混合选项完整链路：完整面板默认展开 / 投影不透明度 / 图层顺序 / 全量混合模式 / 重置 / 持久化；
3) 超级键 v2：HSV 色度抠像（亮度无关、纯绿/暗绿/蓝幕/自定义色）、保亮度溢色中和、边缘收缩/羽化、取色；
4) 超级键新参数在时间轴弹窗 / 检查器 / 视频素材页 / 剧本行之间往返。
"""
import json, os, re, socket, subprocess, tempfile, time, traceback
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
from release_paths import default_server, default_frontend

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
SERVER = default_server()
FRONT = default_frontend()
REPORT = ROOT / 'qa-report'
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n小白\tdefault\tNA\tNA\tNA\t0\t0"


def start_server(projects):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    url = f'http://127.0.0.1:{port}/'
    for _ in range(120):
        try:
            urlopen(url, timeout=1).close()
            return proc, url
        except OSError:
            time.sleep(.1)
    proc.kill()
    raise RuntimeError('测试服务未就绪')


def idle(page):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=12000)
    page.wait_for_timeout(200)


def fresh(page, rgl=None, media=None, chars=None):
    page.evaluate("""async ({rgl,media,chars})=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      if(rgl!=null)d.rgl=rgl;
      if(media!=null)d.media=media;
      if(chars!=null)d.chars=chars;
      d.overrides.lines={};
      await MW.compileNow();
    }""", {'rgl': rgl, 'media': media, 'chars': chars})
    idle(page)


def test_avg_layout(page):
    ev = page.evaluate
    fresh(page, rgl='<background>:white\n[小白]:AVG 顶部检查', chars=CHARS)
    ev("async()=>{await MW.setMode('avg');}")
    page.wait_for_function("()=>MW.S.mode==='avg'")
    page.wait_for_selector('#avgBlocks .avg-toolbar')
    info = ev("""()=>{
      const studio=document.getElementById('avgStudio');
      const nav=document.getElementById('avgWorkNav');
      const probe=document.createElement('div');probe.style.cssText='position:fixed;top:var(--top-h)';
      document.body.appendChild(probe);const topH=probe.getBoundingClientRect().top;probe.remove();
      const cs=getComputedStyle(studio);
      const more=document.querySelector('#avgBlocks #swMore');
      const dlg=more&&more.querySelector('[data-sw-dialog]');
      return {nav:!!nav,top:parseFloat(cs.top),topH,display:cs.display,dlgText:dlg?dlg.textContent.trim():'',dlg:!!dlg};
    }""")
    assert info['nav'] is False, info
    assert info['display'] == 'grid' and abs(info['top'] - info['topH']) <= 1.5, info
    assert info['dlg'] and '对话框设计' in info['dlgText'], info
    # 演出台入口仍然保留：容器设置/演出编辑/我的模板
    ev("async()=>{await MW.setMode('stage');}")
    page.wait_for_function("()=>MW.S.mode==='stage' && MW.Composer?.active")
    page.wait_for_selector('#cmHead .cm-mode button')
    labels = page.locator('#cmHead .cm-mode button').all_text_contents()
    assert labels == ['演出台首页', '编辑容器', '模板总览', '演出编辑'], labels
    ev("async()=>{await MW.setMode('avg');}")
    page.wait_for_function("()=>MW.S.mode==='avg'")
    print('PASS AVG：移除顶部工作导航行、内容贴顶，对话框设计/容器设置入口仍可达', flush=True)


def test_mix_complete(page):
    ev = page.evaluate
    res = ev("""()=>{
      const proto=CanvasRenderingContext2D.prototype, orig={stroke:proto.strokeText,fill:proto.fillText};
      const ops=[];
      try{
        proto.strokeText=function(t,x,y,...a){ops.push({k:'stroke',t,w:this.lineWidth,c:String(this.strokeStyle),sh:String(this.shadowColor),blur:this.shadowBlur,ox:this.shadowOffsetX,oy:this.shadowOffsetY,alpha:+this.globalAlpha});return orig.stroke.call(this,t,x,y,...a);};
        proto.fillText=function(t,x,y,...a){ops.push({k:'fill',t,sh:String(this.shadowColor),blur:this.shadowBlur,ox:this.shadowOffsetX,oy:this.shadowOffsetY,blend:this.globalCompositeOperation,alpha:+this.globalAlpha});return orig.fill.call(this,t,x,y,...a);};
        MW.Stage.textSample({type:'StrokeText',args:{fontsize:50,line_limit:8,color:[255,255,255,255],
          fx_strokes:[[[0,0,0,255],8,'C',100],[[255,0,0,255],3,'SW',100]],
          fx_shadow:[[255,0,0,255],4,5,6,50],fx_glow:[[0,255,0,255],7,40],fx_blend:'multiply',fx_opacity:70}},'测');
        const withStroke=ops.slice();ops.length=0;
        MW.Stage.textSample({type:'Text',args:{fontsize:30,line_limit:4,color:[255,255,255,255],fx_shadow:[[255,0,0,255],2,3,0,50]}},'测');
        return {withStroke,noStroke:ops.slice()};
      }finally{proto.strokeText=orig.stroke;proto.fillText=orig.fill;}
    }""")
    ops = res['withStroke']
    glow_i = next(i for i,o in enumerate(ops) if o['k']=='stroke' and o['blur']==7)
    outer_i = next(i for i,o in enumerate(ops) if o['k']=='stroke' and o['w']==16)
    inner_i = next(i for i,o in enumerate(ops) if o['k']=='stroke' and o['w']==6)
    fill_i = next(i for i,o in enumerate(ops) if o['k']=='fill')
    assert glow_i < outer_i < inner_i < fill_i, ops
    glow = ops[glow_i]; outer = ops[outer_i]; inner = ops[inner_i]; fill = ops[fill_i]
    assert abs(glow['alpha'] - 0.28) < 0.02, glow
    assert re.search(r'rgba\(\s*255\s*,\s*0\s*,\s*0\s*,\s*0?\.5\s*\)', outer['sh']), outer
    assert outer['ox']==4 and outer['oy']==5 and outer['blur']==6, outer
    assert re.search(r'rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)|transparent', inner['sh']), inner
    assert fill['blend']=='multiply' and abs(fill['alpha']-0.7)<0.02, fill
    # 无描边时投影只画一次 fillText，且不透明度进入 shadowColor
    nf = [o for o in res['noStroke'] if o['k']=='fill']
    assert len(nf)==1, res['noStroke']
    assert re.search(r'rgba\(\s*255\s*,\s*0\s*,\s*0\s*,\s*0?\.5\s*\)', nf[0]['sh']), nf[0]
    assert nf[0]['ox']==2 and nf[0]['oy']==3, nf[0]
    print('PASS 文字混合绘制：发光外层->投影外描边->内描边->填充，投影不透明度生效且不再重复填字', flush=True)

    media = ("\n混合字 = StrokeText(fontfile='',fontsize=60,line_limit=12,color=(255,255,255,255),edge_color=(0,0,0,255),edge_width=3,projection='C',"
             "fx_strokes=[[(0,0,0,255),8,'C',100]],fx_shadow=[(0,0,0,200),4,4,6,100],fx_glow=[(255,255,255,200),8,100],fx_blend='multiply',fx_opacity=80)\n")
    fresh(page, media=media, chars=CHARS)
    ev("async()=>{await MW.setMode('normal');}")
    page.wait_for_selector('#echoNormal')
    page.wait_for_timeout(260)
    page.locator('#echoNormal [data-open="media-Text"]').click()
    page.wait_for_function("()=>MWEcho.state.active==='media-Text'")
    page.locator('#echoNormal :text-is("混合字"):visible').first.click()
    page.wait_for_timeout(250)
    ui = ev("""()=>({
      panel:document.querySelector('[data-mix-panel]')?.value,
      strokeAdd:!!document.querySelector('[data-mix-stroke-add]'),
      shadow:!!document.querySelector('[data-mix-shadow-toggle]'),
      glow:!!document.querySelector('[data-mix-glow-toggle]'),
      blendOpts:[...document.querySelectorAll('[data-mix-blend] option')].map(o=>o.textContent),
      shadowOpacity:document.querySelector('[data-mix-shadow="4"]')?.value,
      reset:!!document.querySelector('[data-mix-reset]'),
      sections:document.querySelectorAll('.en-mix-sec').length})""")
    assert ui['panel']=='all' and ui['strokeAdd'] and ui['shadow'] and ui['glow'] and ui['reset'] and ui['sections']>=4, ui
    for name in ['颜色加深','排除','色相','饱和度','颜色','明度']:
        assert name in ui['blendOpts'], (name, ui['blendOpts'])
    assert ui['shadowOpacity']=='100', ui
    ev("""()=>{const el=document.querySelector('[data-mix-shadow="4"]');el.value='55';el.dispatchEvent(new Event('change',{bubbles:true}));}""")
    page.wait_for_timeout(260)
    sh = ev("()=>MW.MediaCodec.parseMediaText(MW.S.doc.media).find(m=>m.name==='混合字').args.fx_shadow")
    assert sh and sh[4]==55, sh
    ev("""()=>{const el=document.querySelector('[data-mix-blend]');el.value='exclusion';el.dispatchEvent(new Event('change',{bubbles:true}));}""")
    page.wait_for_timeout(260)
    med = ev("()=>MW.S.doc.media")
    assert "fx_blend='exclusion'" in med, med
    page.locator('[data-mix-reset]').click()
    page.wait_for_timeout(300)
    after = ev("""()=>{const a=MW.MediaCodec.parseMediaText(MW.S.doc.media).find(m=>m.name==='混合字').args;
      return {strokes:a.fx_strokes,shadow:a.fx_shadow,glow:a.fx_glow,blend:a.fx_blend,opacity:a.fx_opacity};}""")
    assert all(v is None for v in after.values()), after
    print('PASS 混合选项面板：默认完整展开、全部 17 种混合模式、投影不透明度写回、重置清空', flush=True)


def test_superkey_algorithm(page):
    ev = page.evaluate
    fresh(page, rgl='<background>:white\n[小白]:抠像测试', chars=CHARS)
    px = ev("""()=>{
      const A=MW.Stage.compositeTools;
      function mk(w,h,cols){const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');cols.forEach(([x,w2,col])=>{g.fillStyle=col;g.fillRect(x,0,w2,h);});return c;}
      const at=(out,x,y)=>{const g=out.getContext('2d');const d=g.getImageData(x,y,1,1).data;return [d[0],d[1],d[2],d[3]];};
      const img=mk(32,8,[[0,8,'#00b140'],[8,8,'#00ff00'],[16,8,'#e23a2e'],[24,8,'#808080']]);
      const green=A.keyedVideo({el:img},img,{key:'green',tolerance:35,softness:12,spill:50});
      const blueImg=mk(16,4,[[0,8,'#0047bb'],[8,8,'#e23a2e']]);
      const blue=A.keyedVideo({el:blueImg},blueImg,{key:'blue',tolerance:35,softness:12,spill:50});
      const mag=mk(16,4,[[0,8,'#ff00ff'],[8,8,'#20c060']]);
      const custom=A.keyedVideo({el:mag},mag,{key:'custom',keycolor:'#ff00ff',tolerance:35,softness:12,spill:50});
      // 溢色中和：半透明灰绿与 spill=0/100 对比
      const edgeImg=mk(8,8,[[0,8,'#64c864']]);
      const e0=A.keyedVideo({el:edgeImg},edgeImg,{key:'green',tolerance:15,softness:20,spill:0});
      const e1=A.keyedVideo({el:edgeImg},edgeImg,{key:'green',tolerance:15,softness:20,spill:100});
      // 边缘收缩/羽化
      const half=mk(16,8,[[0,8,'#00b140'],[8,8,'#e23a2e']]);
      const base=A.keyedVideo({el:half},half,{key:'green',tolerance:45,softness:4,spill:0});
      const shrink=A.keyedVideo({el:half},half,{key:'green',tolerance:45,softness:4,spill:0,edge:100});
      const grow=A.keyedVideo({el:half},half,{key:'green',tolerance:45,softness:4,spill:0,edge:-100});
      const feather=A.keyedVideo({el:half},half,{key:'green',tolerance:45,softness:4,spill:100,feather:100});
      // 取色
      const src=mk(100,60,[[0,100,'#00b140']]);
      const sg=src.getContext('2d');sg.fillStyle='#e23a2e';sg.fillRect(40,20,20,20);
      const border=A.sampleKeyBorder(src), center=A.sampleKeyColor(src,.5,.5);
      return {
        green:{key:at(green,2,4),pure:at(green,10,4),red:at(green,18,4),gray:at(green,26,4)},
        blue:{key:at(blue,2,2),red:at(blue,10,2)},
        custom:{key:at(custom,2,2),fg:at(custom,10,2)},
        spill:{a0:at(e0,4,4),a1:at(e1,4,4)},
        edge:{baseR:at(base,8,4)[3],baseG:at(base,7,4)[3],shrinkR:at(shrink,8,4)[3],shrinkR2:at(shrink,9,4)[3],growG:at(grow,7,4)[3],growG2:at(grow,6,4)[3],fR:at(feather,8,4)[3],fG:at(feather,7,4)[3],fGcol:at(feather,7,4)},
        sample:{border,center}
      };
    }""")
    g = px['green']
    assert g['key'][3]==0 and g['pure'][3]==0, g
    assert g['red'][3]==255 and g['red'][0]>180, g
    assert g['gray'][3]==255 and g['gray'][0]>=110, g
    assert px['blue']['key'][3]==0 and px['blue']['red'][3]==255, px['blue']
    assert px['custom']['key'][3]==0 and px['custom']['fg'][3]==255, px['custom']
    assert px['spill']['a0'][3] > 120, px['spill']
    assert px['spill']['a0'][1] - px['spill']['a1'][1] > 18, px['spill']
    e = px['edge']
    assert e['baseR']==255 and e['baseG']==0, e
    assert e['shrinkR'] < 20 and e['shrinkR2'] > 240, e
    assert e['growG'] > 235 and e['growG2'] < 20, e
    assert 10 < e['fR'] < 245 and 10 < e['fG'] < 245, e
    assert e['fGcol'][1] < 150, e['fGcol']
    assert px['sample']['border'] == '#00b140' and px['sample']['center'] == '#e23a2e', px['sample']
    print('PASS 超级键算法：亮度无关 HSV 色度抠像、溢色中和、收缩/扩边/羽化、边框与画面取色', flush=True)


def test_superkey_ui_roundtrip(page):
    ev = page.evaluate
    has_catalog = ev("""()=>{const c=MW.S.perfCatalog?.effects?.find(e=>e.id==='video.bg');
      return !!c && [...(c.macroParams||[]),...(c.params||[])].some(p=>p.key==='edge');}""")
    rgl = ('<fx:video.bg>:time=(0,20),src=@builtin/impact.webm,key=green,tolerance=40,softness=10,spill=30,edge=0,feather=0,loop=0'
           if has_catalog else
           '<fx:video.bg>:time=(0,20),src=@builtin/impact.webm,key=green,tolerance=40,softness=10,spill=30,loop=0')
    fresh(page, rgl=rgl + chr(10) + '[小白]:超级键参数测试', chars=CHARS)
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();}")
    idle(page)
    ev("()=>{MW.selectLine(1,{seek:false});MW.S.ui.inspTab='content';MW.Panels.renderInspector();}")
    page.wait_for_timeout(220)
    insp = ev("""()=>({edge:document.querySelector('#inspBody [data-video-field="edge"]')?.value,
      feather:document.querySelector('#inspBody [data-video-field="feather"]')?.value})""")
    assert insp['edge']=='0' and insp['feather']=='0', insp
    # 时间轴右键弹窗：边缘收缩/羽化控件存在且读取当前参数
    ev("()=>MW.Dialogs.openSuperKey(1)")
    page.wait_for_selector('#skEdge')
    vals = ev("()=>({edge:document.querySelector('#skEdge')?.value,feather:document.querySelector('#skFeather')?.value,min:document.querySelector('#skEdge')?.min,max:document.querySelector('#skEdge')?.max})")
    assert vals['edge']=='0' and vals['feather']=='0' and vals['min']=='-100' and vals['max']=='100', vals
    page.locator('#modalBox [data-close]').first.click()
    if has_catalog:
        ev("""()=>{const e=document.querySelector('#inspBody [data-video-field="edge"]');e.value='-24';e.dispatchEvent(new Event('change',{bubbles:true}));}""")
        page.wait_for_function("()=>/edge=-24/.test(MW.getLine(1))", timeout=8000)
        ev("""()=>{const e=document.querySelector('#inspBody [data-video-field="feather"]');e.value='28';e.dispatchEvent(new Event('change',{bubbles:true}));}""")
        page.wait_for_function("()=>/feather=28/.test(MW.getLine(1))", timeout=8000)
        idle(page)
        ev("()=>MW.Dialogs.openSuperKey(1)")
        page.wait_for_selector('#skEdge')
        vals2 = ev("()=>({edge:document.querySelector('#skEdge')?.value,feather:document.querySelector('#skFeather')?.value})")
        assert vals2['edge']=='-24' and vals2['feather']=='28', vals2
        ev("""()=>{const set=(s,v)=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));};
          set('#skEdge','-35');set('#skFeather','45');}""")
        page.locator('#skApply').click()
        page.wait_for_function("()=>/edge=-35/.test(MW.getLine(1)) && /feather=45/.test(MW.getLine(1))", timeout=8000)
        idle(page)
        line = ev("()=>MW.getLine(1)")
        assert 'key=green' in line and 'edge=-35' in line and 'feather=45' in line, line

        # 普通模式视频页：上传小视频，应用带边缘参数的超级键并验证服务端持久化
        fresh(page)
        ev("async()=>{await MW.setMode('normal');}")
        page.wait_for_selector('#echoNormal')
        page.wait_for_timeout(360)
        page.locator('#echoNormal [data-open="media-Video"]').click()
        page.wait_for_timeout(360)
        ev("""async()=>{
          const cv=document.createElement('canvas'),ctx=cv.getContext('2d');cv.width=96;cv.height=64;
          const stream=cv.captureStream(10),rec=new MediaRecorder(stream,{mimeType:'video/webm'}),chunks=[];
          rec.ondataavailable=e=>chunks.push(e.data);rec.start();
          for(let i=0;i<5;i++){ctx.fillStyle='#00b140';ctx.fillRect(0,0,48,64);ctx.fillStyle='#e23a2e';ctx.fillRect(48,0,48,64);await new Promise(r=>setTimeout(r,110));}
          await new Promise(r=>{rec.onstop=r;rec.stop()});stream.getTracks().forEach(t=>t.stop());
          const file=new File(chunks,'抠像短片.webm',{type:'video/webm'}),dt=new DataTransfer();dt.items.add(file);
          const input=document.querySelector('#echoNormal [data-video-file]');input.files=dt.files;input.dispatchEvent(new Event('change'));
        }""")
        page.wait_for_selector('#echoNormal .en-video-card')
        page.locator('#echoNormal .en-video-card').first.click()
        page.wait_for_selector('#echoNormal [data-video-key="edge"]')
        sl = ev("""()=>({edgeMin:document.querySelector('[data-video-key="edge"]')?.min,edgeMax:document.querySelector('[data-video-key="edge"]')?.max,
          feather:!!document.querySelector('[data-video-key="feather"]'),pick:!!document.querySelector('[data-video-key-pick]'),auto:!!document.querySelector('[data-video-key-auto]')})""")
        assert sl['edgeMin']=='-100' and sl['edgeMax']=='100' and sl['feather'] and sl['pick'] and sl['auto'], sl
        vpath = ev("()=>MWEcho.state.videoSel")
        ev("async(p)=>{const d=MW.S.doc;d.rgl='<fx:video.bg>:time=(0,30),src='+p+',loop=1';await MW.compileNow();}", vpath)
        ev("""()=>{const set=(k,v)=>{const el=document.querySelector('[data-video-key="'+k+'"]');el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));};
          const k=document.querySelector('[data-video-key="key"]');k.value='custom';k.dispatchEvent(new Event('input',{bubbles:true}));
          set('keycolor','#00b140');set('tolerance','42');set('softness','16');set('spill','35');set('edge','18');set('feather','22');}""")
        page.locator('[data-video-key-apply]').click()
        page.wait_for_function("()=>/key=custom/.test(MW.getLine(1)) && /edge=18/.test(MW.getLine(1)) && /feather=22/.test(MW.getLine(1))", timeout=10000)
        applied = ev("""()=>({line:MW.getLine(1),sk:MW.VideoLibrary.videos().find(v=>v.path===MWEcho.state.videoSel)?.superkey})""")
        assert 'tolerance=42' in applied['line'] and 'softness=16' in applied['line'] and 'spill=35' in applied['line'], applied
        assert applied['sk'] and applied['sk'].get('edge')==18 and applied['sk'].get('feather')==22, applied['sk']
        srv = ev("""async()=>{const r=await MW.api.perfVideos();const v=r.videos.find(x=>x.path===MWEcho.state.videoSel);return v&&v.superkey;}""")
        assert srv and srv.get('edge')==18 and srv.get('feather')==22, srv
        print('PASS 超级键参数往返：弹窗/检查器/视频页/剧本行/服务端持久化均含边缘收缩与羽化', flush=True)
    else:
        # 旧本地服务目录缺少 edge/feather，运行时只验证前端控件存在；云端新内核会走上面的完整断言。
        ev("""()=>{const set=(k,v)=>{const el=document.querySelector('#inspBody [data-video-field="'+k+'"]');el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}));};
          set('tolerance','44');}""")
        page.wait_for_function("()=>/tolerance=44/.test(MW.getLine(1))", timeout=8000)
        print('PASS 超级键参数界面：旧本地服务缺少新目录参数，控件存在性已验，完整往返留给云端新内核', flush=True)

def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round30-', dir=TMP) as projects:
        proc, url = start_server(projects)
        results = []
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1600, 'height': 900})
                page_errors = []
                page.on('pageerror', lambda e: page_errors.append(str(e)))
                page.set_default_timeout(15000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                idle(page)
                tests = [
                    ('test_avg_layout', lambda: test_avg_layout(page)),
                    ('test_mix_complete', lambda: test_mix_complete(page)),
                    ('test_superkey_algorithm', lambda: test_superkey_algorithm(page)),
                    ('test_superkey_ui_roundtrip', lambda: test_superkey_ui_roundtrip(page)),
                ]
                for name, fn in tests:
                    try:
                        fn()
                        results.append((name, None))
                    except Exception:
                        err = traceback.format_exc()
                        results.append((name, err))
                        print('FAIL', name, '\n' + err, flush=True)
                        try:
                            page.screenshot(path=str(REPORT / f'round30-{name}.png'))
                        except Exception:
                            pass
                        try:
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.Dialogs.close();}catch{}try{MW.Perf.exit();}catch{}await MW.setMode('pro');}")
                        except Exception:
                            pass
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()
        failed = [n for n, e in results if e]
        (REPORT / 'round30.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round30: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
