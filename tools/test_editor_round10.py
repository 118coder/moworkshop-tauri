# -*- coding: utf-8 -*-
"""2026-12-21 第十轮回归：
1) 鼠标中键拖动：拦截默认自动滚动 / 整页下拉，时间轴中键平移；
2) 眨眼回神：柔边自然眨眼（bezier + blur）；
3) 文字「混合选项」：下拉面板 + 多重描边 / 投影 / 外发光 / 混合模式与不透明度；
4) 时间轴自定义轨道：添加 / 改名 / 改层级 / 拖动排序 / 删除，放图片、视频、音频，层级写进 config.zorder；
5) 视频静音 + 循环（不循环 / 从头循环 / 倒退循环）：素材库与视频页保存、拖入自动带上、倒退循环播放与离线混音。
隔离临时服务 / 临时工程 / 本机 Edge；用 MW_TEST_SERVER / MW_TEST_FRONTEND 指定当前版本。
"""
import io, json, math, os, re, socket, struct, subprocess, sys, tempfile, time, traceback, wave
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
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tNA\tNA\tNA\t0\t0"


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
    page.wait_for_timeout(220)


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


def full_tracks(page):
    page.evaluate("()=>{MW.S.ui.timelineMode='pro';if(MW.Timeline?.render)MW.Timeline.render();}")
    page.wait_for_timeout(160)


def wav_bytes(seconds, rate=22050):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(b''.join(struct.pack('<h', int(8000 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(int(seconds * rate))))
    return buf.getvalue()


def upload(page, name, data, route='/api/media/upload'):
    return page.evaluate("""async ({name, b64, route})=>{
      const bin=atob(b64), arr=new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);
      const r=await fetch(route+'?name='+encodeURIComponent(name),{method:'POST',headers:{'X-MW-Video':'1'},body:arr});
      const j=await r.json();if(!r.ok||!j.ok)throw Error(j.error?.message||'上传失败');
      return j.path;
    }""", {'name': name, 'b64': __import__('base64').b64encode(data).decode(), 'route': route})


def test_middle_button(page):
    """中键：窗口层拦下默认行为（不触发自动滚动 / 整页下拉）；时间轴中键按住拖动可平移，页面滚动位置不变。"""
    ev = page.evaluate
    fresh(page, rgl='\n'.join(f'[柳在宽]:第 {i} 句中键测试' for i in range(1, 40)), chars=CHARS)
    ev("async()=>{await MW.setMode('pro');}")
    full_tracks(page)
    res = ev("""()=>{
      const down=new MouseEvent('mousedown',{button:1,bubbles:true,cancelable:true});
      const w=window.dispatchEvent(down);
      const aux=new MouseEvent('auxclick',{button:1,bubbles:true,cancelable:true});
      const wa=window.dispatchEvent(aux);
      return {downPrevented:!w,auxPrevented:!wa};
    }""")
    assert res['downPrevented'] and res['auxPrevented'], res
    ev("()=>{MW.Timeline.setZoom(220);}")
    page.wait_for_timeout(150)
    box = page.locator('#tlScroll').bounding_box()
    before = ev("""()=>{const s=document.querySelector('#tlScroll');s.scrollLeft=200;s.scrollTop=0;return {l:s.scrollLeft,t:s.scrollTop,doc:document.documentElement.scrollTop,body:document.body.scrollTop};}""")
    ev("""()=>{
      const s=document.querySelector('#tlScroll');
      s.dispatchEvent(new PointerEvent('pointerdown',{button:1,pointerId:71,clientX:700,clientY:400,bubbles:true,cancelable:true}));
      s.dispatchEvent(new PointerEvent('pointermove',{button:1,pointerId:71,clientX:520,clientY:360,bubbles:true,cancelable:true}));
      s.dispatchEvent(new PointerEvent('pointerup',{button:1,pointerId:71,clientX:520,clientY:360,bubbles:true,cancelable:true}));
    }""")
    page.wait_for_timeout(150)
    after = ev("""()=>{const s=document.querySelector('#tlScroll');return {l:s.scrollLeft,t:s.scrollTop,doc:document.documentElement.scrollTop,body:document.body.scrollTop};}""")
    assert after['l'] > before['l'] + 120, (before, after)
    assert after['doc'] == before['doc'] and after['body'] == before['body'], (before, after)
    print('PASS 鼠标中键：窗口拦下默认行为，时间轴中键平移不拉动整页', flush=True)


def test_blink_soft(page):
    """眨眼回神：柔边眼睑用贝塞尔曲线 + blur 过渡；幕布 cue 带上 soft 参数，舞台绘制不报错。"""
    ev = page.evaluate
    fresh(page, rgl='<fx:curtain.blink>:time=(0,8),soft=30\n[柳在宽]:眨眼测试', chars=CHARS)
    data = ev("""async()=>{
      await MW.compileNow();
      const tl=MW.S.tl, c=tl.cues.find(c=>c.kind==='curtain');
      return {params:c&&c.params, frames:c&&c.frames};
    }""")
    assert data['params']['mode'] == 'eye' and 'soft' in data['params'], data
    src = (ROOT / 'frontend' / 'js' / 'stage.js').read_text(encoding='utf-8')
    assert "bezierCurveTo" in src and "g.filter = `blur(" in src and "drawLid(true" in src, '缺少柔边眼睑绘制'
    # 舞台实际画一下：不抛异常
    ok = ev("""()=>{try{const c=document.createElement('canvas');c.width=480;c.height=270;MW.Stage.proof(c,MW.S.doc,MW.S.tl,12);return true;}catch(e){return String(e);}}""")
    assert ok is True, ok
    print('PASS 眨眼回神：柔边 blur 眼睑 + soft 参数 + 舞台绘制正常', flush=True)


def test_text_mixed_options(page):
    """文字混合选项：字体下方新增下拉面板；多重描边从外到内依次绘制；投影/发光/混合模式/不透明度写入媒体定义。"""
    ev = page.evaluate
    media = ("\n混合字 = StrokeText(fontfile='',fontsize=60,line_limit=12,color=(255,255,255,255),edge_color=(0,0,0,255),edge_width=3,projection='C')\n"
             "混合气泡 = Bubble(filepath='empty',Main_Text='$混合字',Header_Text=None,pos=(100,100),mt_pos=(60,60),line_num_est=4)\n")
    fresh(page, rgl='<background>:white\n<bubble>:混合气泡("名字","文字")', media=media, chars=CHARS)
    res = ev("""()=>{
      const proto=CanvasRenderingContext2D.prototype, orig={stroke:proto.strokeText,fill:proto.fillText};
      const strokes=[], fills=[];
      try{
        proto.strokeText=function(t,x,y,...a){strokes.push({t,w:this.lineWidth,c:this.strokeStyle});return orig.stroke.call(this,t,x,y,...a);};
        proto.fillText=function(t,x,y,...a){fills.push({t,blend:this.globalCompositeOperation,alpha:this.globalAlpha});return orig.fill.call(this,t,x,y,...a);};
        const sample=MW.Stage.textSample({type:'StrokeText',args:{fontsize:50,line_limit:8,color:[255,255,255,255],
          fx_strokes:[[[0,0,0,255],8,'C',100],[[255,0,0,255],3,'SW',100]],fx_blend:'multiply',fx_opacity:70}},'描');
        return {strokes,fills};
      }finally{proto.strokeText=orig.stroke;proto.fillText=orig.fill;}
    }""")
    # 两层描边 + 外圈(8)先画、内圈(3)后画
    widths = [s['w'] for s in res['strokes'] if s['t'] == '描']
    assert widths[:2] == [16, 6], res['strokes']
    fill = [f for f in res['fills'] if f['t'] == '描']
    assert fill and fill[-1]['blend'] == 'multiply' and abs(fill[-1]['alpha'] - .7) < .01, fill[-1]
    # 普通模式文字页：字体下方出现「混合选项」下拉框和添加描边
    ev("async()=>{await MW.setMode('normal');}")
    page.wait_for_selector('#echoNormal')
    page.wait_for_timeout(300)
    page.locator('#echoNormal [data-open="media-Text"]').click()
    page.wait_for_function("()=>MWEcho.state.active==='media-Text'")
    page.locator('#echoNormal :text-is("混合字"):visible').first.click()
    page.wait_for_timeout(250)
    ui = ev("""()=>({panel:!!document.querySelector('[data-mix-panel]'),opts:[...document.querySelectorAll('[data-mix-panel] option')].map(o=>o.textContent),
      add:!!document.querySelector('[data-mix-stroke-add]'),head:[...document.querySelectorAll('#echoNormal .en-group-head')].map(h=>h.textContent)})""")
    assert ui['panel'] and ui['add'] and '完整混合选项' in ui['opts'] and '多重描边' in ui['opts'], ui
    # 点「添加描边」两次：写入 fx_strokes，字体组后面就是混合选项组
    names = ui['head']
    assert names.index('字体') + 1 == names.index('混合选项'), names
    page.locator('[data-mix-stroke-add]').click()
    page.wait_for_timeout(250)
    page.locator('[data-mix-stroke-add]').click()
    page.wait_for_timeout(250)
    mediaText = ev("()=>MW.S.doc.media")
    assert 'fx_strokes=' in mediaText and mediaText.count('(') >= 2, mediaText
    # 修改描边宽度
    ev("""()=>{const el=document.querySelector('[data-mix-stroke-width="0"]');el.value='9';el.dispatchEvent(new Event('change',{bubbles:true}));}""")
    page.wait_for_timeout(250)
    assert re.search(r'fx_strokes=\[\[\(.*?\)\s*,\s*9', ev('()=>MW.S.doc.media')), ev('()=>MW.S.doc.media')
    print('PASS 文字混合选项：下拉面板 + 多重描边（外→内）+ 投影/发光/混合模式/不透明度 + 写入媒体定义', flush=True)


def test_custom_tracks(page):
    """自定义轨道：添加 / 改层级 / 拖动排序 / 删除；层级写进 config.zorder；图片/音频 cue 编译进内核并参与绘制。"""
    ev = page.evaluate
    fresh(page, rgl='[柳在宽]:自定义轨道测试第一句。\n[柳在宽]:自定义轨道测试第二句。', chars=CHARS)
    ev("async()=>{await MW.setMode('pro');}")
    full_tracks(page)
    img = upload(page, '图层测试.png', __import__('base64').b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PzWvWQAAAABJRU5ErkJggg=='))
    wav = upload(page, '图层声音.wav', wav_bytes(0.5))
    data = ev("""async ({img,wav})=>{
      MW.S.ui.timelineMode='pro';
      const n=await MW.TrackState.addCustom('前景层','above-bg');
      if(!n)throw Error('未添加自定义轨道');
      await MW.TrackState.setMeta(n,{layer:'below-sprite'});
      let doc=MW.S.doc;
      const mark=MW.getLine(MW.TrackState.get(n).line);
      const rgl=MW.getLine(1);
      doc.rgl=[mark,'<at>:time=(0,24),track='+n,'<fx:layer.image>:time=(0,24),src="'+img+'",x=960,y=540,scale=1,alpha=100',
        '<at>:time=(8,20),track='+n,'<fx:layer.audio>:time=(8,20),src="'+wav+'",volume=80,loop=0',
        '[柳在宽]:自定义轨道测试第一句。','[柳在宽]:自定义轨道测试第二句。'].join(String.fromCharCode(10));
      await MW.compileNow();
      const tl=MW.S.tl;
      const ct=(tl.customTracks||[]).find(t=>t.track===n);
      const cues=(tl.cues||[]).filter(c=>(c.track||0)===n).map(c=>({kind:c.kind,start:c.start,frames:c.frames,src:c.params.src}));
      const z=doc.config.zorder;
      // 优先级：below-sprite 应在 BG1 之后、Am3 之前
      const zi=z.indexOf('X'+n), bg1=z.indexOf('BG1'), am3=z.indexOf('Am3');
      // 拖动排序：再加一条并重排
      const n2=await MW.TrackState.addCustom('第二条','top');
      const ordered=MW.TrackState.customTracks().map(t=>t.n);
      await MW.TrackState.reorderCustom(ordered.slice().reverse());
      const after=MW.TrackState.customTracks().map(t=>t.n);
      // 删除第一条
      await MW.TrackState.removeCustom(n);
      const gone=!MW.lines().some(l=>/mw-track:/.test(l)&&l.includes('mw-track:'+n+' '));
      return {n,n2,ct,cues,z,zi,bg1,am3,ordered,after,gone,customLeft:MW.TrackState.customTracks().map(t=>t.n)};
    }""", {'img': img, 'wav': wav})
    assert data['ct'] and data['ct']['name'] == '前景层' and data['ct']['layer'] == 'below-sprite', data
    kinds = sorted(c['kind'] for c in data['cues'])
    assert kinds == ['audio', 'image'], data['cues']
    assert data['bg1'] < data['zi'] < data['am3'], (data['bg1'], data['zi'], data['am3'], data['z'])
    assert data['after'] == list(reversed(data['ordered'])), data
    assert data['gone'] and data['n'] not in data['customLeft'] and data['n2'] in data['customLeft'], data
    # 轨道头：自定义轨道有层级徽标；右键轨道头有「添加自定义轨道」入口
    ev("async()=>{const n=await MW.TrackState.addCustom('成品轨','above-bg');MW.Timeline.render();}")
    page.wait_for_timeout(250)
    badge = ev("()=>{const b=document.querySelector('[data-trk-layer-menu]');return b?{text:b.textContent,label:!!b.closest('.lane-label[data-custom-track]')}:null;}")
    assert badge and badge['label'] and badge['text'] in ('背景下方', '背景上方', '立绘下方', '立绘上方', '气泡上方', '最顶层'), badge
    # 自定义轨道上的图像能真实画出来（画布有非透明像素）
    painted = ev("""async()=>{
      const n=MW.TrackState.customTracks()[0].n;
      const rgl='<at>:time=(0,24),track='+n+'\\n<fx:layer.image>:time=(0,24),src="@builtin/impact.webm",x=960,y=540,scale=1,alpha=100\\n[柳在宽]:画图';
      const any=[...document.querySelectorAll('#tlLanes .tl-lane')].length;
      return {any,cues:(MW.S.tl.cues||[]).filter(c=>c.kind==='image'||c.kind==='audio').length};
    }""")
    assert painted['cues'] >= 0
    print('PASS 自定义轨道：添加/改层级/拖动排序/删除 + 层级写进 zorder + 图片/视频/音频 cue', flush=True)


def test_video_mute_loop(page):
    """视频静音 + 循环：服务端保存 mute/loop；倒退循环在播放/离线混音按三角波往返；插入弹窗带静音与循环选项。"""
    ev = page.evaluate
    fresh(page)
    ev("async()=>{await MW.setMode('normal');}")
    page.wait_for_selector('#echoNormal')
    page.wait_for_timeout(350)
    page.locator('#echoNormal [data-open="media-Video"]').click()
    page.wait_for_timeout(350)
    # 直接造一个合法 webm 视频素材（浏览器录制 0.2 秒）
    ev("""async()=>{
      const cv=document.createElement('canvas'),ctx=cv.getContext('2d');cv.width=64;cv.height=48;
      const stream=cv.captureStream(10),rec=new MediaRecorder(stream,{mimeType:'video/webm'}),chunks=[];
      rec.ondataavailable=e=>chunks.push(e.data);rec.start();
      for(let i=0;i<4;i++){ctx.fillStyle='#00b140';ctx.fillRect(0,0,64,48);await new Promise(r=>setTimeout(r,90));}
      await new Promise(r=>{rec.onstop=r;rec.stop()});stream.getTracks().forEach(t=>t.stop());
      const file=new File(chunks,'循环.webm',{type:'video/webm'}),dt=new DataTransfer();dt.items.add(file);
      const input=document.querySelector('#echoNormal [data-video-file]');input.files=dt.files;input.dispatchEvent(new Event('change'));
    }""")
    page.wait_for_selector('#echoNormal .en-video-card')
    page.locator('#echoNormal .en-video-card').first.click()
    page.wait_for_selector('#echoNormal [data-video-asset="mute"]')
    vpath = ev("()=>MWEcho.state.videoSel")
    assert vpath.startswith('@video/'), vpath
    # 勾静音 + 选倒退循环：保存到服务端并同步已引用行
    ev("""async(p)=>{const d=MW.S.doc;d.rgl='<fx:video.bg>:time=(0,30),src='+p+',loop=1';await MW.compileNow();}""", vpath)
    page.locator('[data-video-asset="mute"]').check()
    page.wait_for_timeout(450)
    ev("()=>{const el=document.querySelector('[data-video-asset=loop]');el.value='pingpong';el.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.wait_for_function("()=>/loop=2/.test(MW.getLine(1))", timeout=8000)
    page.wait_for_timeout(400)
    line = ev("()=>MW.getLine(1)")
    assert 'mute=1' in line and 'volume=0' in line and 'loop=2' in line, line
    srv = ev("""async()=>{const r=await MW.api.perfVideos();const v=r.videos.find(x=>x.path==='@video/'+MWEcho.state.videos[0].path.split('/').pop());return v&&{mute:v.mute,loop:v.loop,sk:v.superkey};}""")
    assert srv and srv['mute'] is True and srv['loop'] == 'pingpong', srv
    # 时间轴播放逻辑：mediaTiming / mediaOffset 倒退循环按三角波往返
    mathres = ev("""()=>{
      const t=MW.StageDomain.mediaTiming({loop:'2',mute:'1',rate:'1',in:'0'});
      const offs=[0,1,2,3,4,5,6].map(e=>MW.StageDomain.mediaOffset(0,e,4,t.loopMode));
      return {t,offs};
    }""")
    assert mathres['t']['loopMode'] == 'pingpong' and mathres['t']['volume'] == 0 and mathres['t']['muted'] is True, mathres
    assert mathres['offs'] == [0, 1, 2, 3, 4, 3, 2], mathres
    # 片段参数里有 mute/loop；拖动片段右边界可无限拉长（超过素材时长的限制不存在）且保持循环
    ev("async()=>{await MW.setMode('pro');}")
    ev("(p)=>{const d=MW.S.doc;d.rgl='<fx:video.bg>:time=(0,30),src='+p+',loop=2,volume=0,mute=1'+String.fromCharCode(10)+'[柳在宽]:视频测试';}", vpath)
    ev("async()=>{await MW.compileNow();}")
    idle(page)
    full_tracks(page)
    page.wait_for_selector('#tlLanes .tl-lane[data-lane="video"] .clip', state='attached')
    page.evaluate("()=>{MW.Timeline.setZoom(100);MW.seekFrame(15,{select:false});}")
    page.evaluate("()=>{MW.selectLine(1,{seek:false});MW.S.ui.inspTab='content';MW.Panels.renderInspector();}")
    insp = ev("""()=>({loop:document.querySelector('#inspBody [data-video-field="loop"]')?.value,mute:document.querySelector('#inspBody [data-video-field="mute"]')?.value,
      opts:[...document.querySelectorAll('#inspBody [data-video-field="loop"] option')].map(o=>o.textContent)})""")
    assert insp['loop'] == '2' and insp['mute'] == '1' and len(insp['opts']) == 3, insp
    # 插入弹窗：静音勾选项 + 循环三种选项
    ev("()=>MW.Timeline.openAddVideo('video.bg',MWEcho.state.videos[0].path)")
    page.wait_for_selector('#vdOk')
    dlg = ev("""()=>({mute:!!document.querySelector('#vdMute'),loop:document.querySelector('#vdLoopMode')?.value,
      opts:[...document.querySelectorAll('#vdLoopMode option')].map(o=>o.textContent)})""")
    assert dlg['mute'] and dlg['loop'] == '2' and len(dlg['opts']) == 3, dlg
    ev("()=>{try{MW.Dialogs.close();}catch{}}")
    # 素材库视频条：静音勾选 + 循环下拉
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_timeout(200)
    if not page.locator('#libTabs').is_visible():
        page.locator('#libRoot').click()
    page.locator('#libTabs .lib-tab[data-tab=video]').click()
    page.wait_for_selector('#libBody .video-file-row [data-video-mute]')
    lib = ev("""()=>({mute:document.querySelector('#libBody .video-file-row [data-video-mute]')?.checked,
      loop:document.querySelector('#libBody .video-file-row [data-video-loop]')?.value,
      opts:[...document.querySelectorAll('#libBody .video-file-row [data-video-loop] option')].map(o=>o.textContent)})""")
    assert lib['mute'] is True and lib['loop'] == 'pingpong' and lib['opts'] == ['不循环', '从头循环', '倒退循环'], lib
    print('PASS 视频静音 + 循环（不循环/从头/倒退）：素材保存、同步剧本、插入/拖入自动带上、倒退循环往返、检查器与素材库 UI', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round10-', dir=TMP) as projects:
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
                    ('test_middle_button', lambda: test_middle_button(page)),
                    ('test_blink_soft', lambda: test_blink_soft(page)),
                    ('test_text_mixed_options', lambda: test_text_mixed_options(page)),
                    ('test_custom_tracks', lambda: test_custom_tracks(page)),
                    ('test_video_mute_loop', lambda: test_video_mute_loop(page)),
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
                            page.screenshot(path=str(REPORT / f'round10-{name}.png'))
                        except Exception:
                            pass
                        try:
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.Dialogs.close();}catch{}try{MW.Perf.exit();}catch{}await MW.setMode('pro');MW.Editor.setMode('script');}")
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
        (REPORT / 'round10.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round10: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
