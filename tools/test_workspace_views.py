"""工作区回归。只用隔离的本机服务、临时工程和现有 Edge。"""
import os, socket, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP']=os.environ['TMP']=str(TMP)
sys.path.insert(0,str(Path(__file__).resolve().parent))
from release_paths import default_server,default_frontend
SERVER=default_server(ROOT)
FRONT=default_frontend(ROOT)

def test(page, url):
    errors=[]
    page.on('pageerror',lambda exc:errors.append(str(exc)))
    page.on('console',lambda msg:print('console',msg.text[:220]) if msg.type=='error' else None)
    page.on('response',lambda res:print('HTTP',res.status,res.url[:100]) if res.status>=400 else None)
    page.set_default_timeout(6500)
    loc=page.locator
    geom=lambda sel:loc(sel).bounding_box()
    def snap(name):
        if os.getenv('MW_SHOTS'):
            page.wait_for_timeout(320)
            page.screenshot(path=str(TMP/f'views-{name}.jpg'),quality=85)
    def mode(name):
        loc(f'#modeSwitch [data-mode={name}]').click()
        page.wait_for_function('m=>MW.S.mode===m',arg=name)
    try:
        page.goto(url+'?desktop=1&tauri=1',wait_until='networkidle')
        page.wait_for_function('MW.S.ready && MW.Home.active && !MW.S.doc')
        snap('home')
        assert not loc('#workspace').is_visible() and not loc('#echoNormal').is_visible()
        loc('#homeOpen').click();loc('#projOpenRgpj').wait_for();loc('#modalRoot .right [data-close]').last.click()
        loc('#homeSmart').click();loc('#smartSample').wait_for(state='attached');page.keyboard.press('Escape')
        loc('#homeNew').click();loc('#npName').fill('褪色相册');loc('#npOk').click()
        page.wait_for_function('MW.S.ui.lastSaved>0 && !MW.Home.active')
        loc('[data-act=closeProj]').click();loc('[data-recent]').first.click()
        page.wait_for_function('MW.S.doc?.meta.name==="褪色相册" && MW.S.tl!==null')
        page.evaluate("localStorage.setItem('mw.autosave','off')")
        page.evaluate("MW.S.doc.rgl+='\\n# 未保存改动';MW.S.ui.dirty=true");loc('[data-act=closeProj]').click();loc('.nd-foot [data-r="0"]').click()
        assert page.evaluate('!!MW.S.doc && MW.S.ui.dirty && !MW.Home.active')
        loc('[data-act=closeProj]').click();loc('.nd-foot [data-r="1"]').click();loc('#clearRecent').click()
        page.reload(wait_until='networkidle');assert not loc('[data-recent]').count()
        loc('#homeOpen').click();loc('.pr-open').first.click();loc('[data-open=media-Video]').click()
        print('PASS 首页、两种新建入口、实际新建与重开、取消与确认关闭、清除历史不删项目')
        snap('normal')
        page.evaluate('''async()=>{
          const cv=document.createElement('canvas'),ctx=cv.getContext('2d');cv.width=96;cv.height=64;
          const stream=cv.captureStream(10),rec=new MediaRecorder(stream,{mimeType:'video/webm'}),chunks=[];
          rec.ondataavailable=e=>chunks.push(e.data);rec.start();
          for(let i=0;i<5;i++){ctx.fillStyle=i%2?'blue':'orange';ctx.fillRect(0,0,96,64);await new Promise(r=>setTimeout(r,110));}
          await new Promise(r=>{rec.onstop=r;rec.stop()});stream.getTracks().forEach(t=>t.stop());
          const file=new File(chunks,'短片.webm',{type:'video/webm'}),dt=new DataTransfer();dt.items.add(file);
          const input=document.querySelector('#echoNormal [data-video-file]');input.files=dt.files;input.dispatchEvent(new Event('change'));
        }''')
        loc('#echoNormal .en-video-card').first.wait_for()
        assert '<fx:video.' not in page.evaluate('MW.S.doc.rgl')
        mode('pro');loc('#libTabs [data-tab=video]').click()
        loc('#libBody .video-files button span').first.click()
        assert loc('#vdSrc').count()==0 and loc('#libBody .video-files button.selected').count()==1
        loc('#libBody .video-files button b').first.click()
        assert loc('#vdSrc').input_value().endswith('.webm');loc('[data-vmode="video.play"]').click();loc('#vdOk').click()
        page.wait_for_function('MW.S.doc.rgl.includes("<fx:video.play>") && MW.S.tl.cues.some(c=>c.id==="video.play")')
        loc('#libRoot').click();assert not loc('#libTabs').is_visible();loc('#libRoot').click()
        print('PASS 真实 WebM 导入、跨模式复用、插入整屏视频、文件夹折叠')
        page.goto(url+'?mode=pro&shot=pro',wait_until='networkidle')
        page.evaluate("async()=>{const r=await MW.api.sample();await MW.replaceProject(()=>r)}")
        assert loc('#proQuick button').all_text_contents()==['剧本对照','时间轴模式','完全预览']
        assert loc('#tlAddVideo,#tlAddTrack').count()==0
        probe=page.evaluate("""async()=>{
            const tl=structuredClone(MW.S.tl),seg=tl.segments.find(s=>s.scene?.bubbles?.length && s.dialogue && s.frames>8);
            const bg=document.createElement('canvas');bg.width=260;bg.height=90;
            const url=bg.toDataURL(),b=seg.scene.bubbles[0];
            Object.assign(b,{image:url,text:'影',effect:'all',spans:[{text:'影',fg:'#112233',bold:true}]});
            const frame=seg.start+seg.frames-2, dest=document.createElement('canvas');
            const ready=new Promise((resolve,reject)=>{
              const off=MW.on('asset-loaded',path=>{if(path===url){off();resolve();}});
              setTimeout(()=>reject(Error('气泡底图加载超时')),3000);
            });
            MW.Stage.proof(dest,MW.S.doc,tl,frame);await ready;
            const p=CanvasRenderingContext2D.prototype,draw=p.drawImage,fill=p.fillText,results=[];
            try{
              for(const w of [960,1920]){
                const trace={width:w,images:0,marks:[]};dest.width=w;dest.height=w*9/16;
                p.drawImage=function(img,...args){if(img.src===url)trace.images++;return draw.call(this,img,...args)};
                p.fillText=function(text,...args){if(text==='影')trace.marks.push([this.shadowColor,this.shadowBlur,this.fillStyle]);return fill.call(this,text,...args)};
                MW.Stage.proof(dest,MW.S.doc,tl,frame);results.push(trace);
              }
            }finally{p.fillText=fill;p.drawImage=draw;}
            return results;
        }""")
        print('图片气泡绘制',probe)
        assert all(t['images']==1 and t['marks']==[['rgba(0, 0, 0, 0)',0,'#112233']] for t in probe)
        for width,height,name in [(900,560,'minimum'),(1100,720,'narrow')]:
            page.set_viewport_size({'width':width,'height':height});page.wait_for_timeout(220);snap(name)
            assert geom('#scriptDock')['width']>=200 and geom('#stageArea')['width']>=200
            assert geom('#scriptDock')['x']+geom('#scriptDock')['width']<=geom('#stageArea')['x']+1
        print('PASS 900x560 和 1100x720 小窗口剧本与画面并排')
        page.set_viewport_size({'width':1440,'height':900})
        snap('pro')
        geom=lambda sel:loc(sel).bounding_box()
        assert geom('#scriptDock')['x']+geom('#scriptDock')['width']<=geom('#stageArea')['x']+1
        old=geom('#timelineWrap')['height']
        loc('[data-pro=timeline]').click();snap('timeline')
        assert not loc('#library').is_visible() and loc('#inspector').is_visible() and geom('#timelineWrap')['height']>old
        loc('#tlGutter .lane-label').first.click(button='right');loc('#ctxRoot').get_by_text('添加轨道').click()
        page.wait_for_function('MW.S.doc.rgl.includes("mw-track:")')
        loc('[data-pro=stage]').click();snap('preview')
        assert not loc('#timelineWrap').is_visible() and not loc('#proQuick').is_visible() and loc('#playBtn').is_visible()
        loc('#playBtn').click();page.wait_for_function('MW.S.playing');loc('#playBtn').click();page.keyboard.press('Escape')
        loc('[data-pro=script]').click();loc('#library').wait_for();loc('#scriptDock').wait_for()
        print('PASS 三种专业视图、预览播放退出、右键添加轨道')
        mode('stage');loc('#cmRack').wait_for();snap('rack')
        assert loc('#cmHead .cm-mode button').all_text_contents()==['容器设置','演出编辑','我的模板']
        loc('#cmHead [data-cm="tab:效果预设"]').click();loc('#cmEffects').wait_for()
        loc('#cmHead [data-cm="page:templates"]').click();loc('#cmRack .cm-tpl-page [data-cm=import]').wait_for()
        loc('#cmHead [data-cm="page:rack"]').click();loc('[data-cm=rackGo]').click();loc('#cmCanvas').wait_for()
        print('PASS 演出台三选项卡及时间轴编辑入口')
        mode('pro');loc('#scriptDock [data-dock=code]').click()
        text='#s 序幕\n<背景>：white\n'+'[KP]:读信\n'*28+'〈AVG分段〉：重逢\n[KP]:山下\n<背景>:black\n[KP]:山上\n<AVG分段>\n[KP]:天亮'
        loc('#codeInput').fill(text);loc('#codeInput').blur()
        page.wait_for_function('MW.S.doc.rgl.includes("# mw-fragment 重逢")')
        page.evaluate('MW.compileNow()');mode('avg');snap('avg')
        rows=loc('#avgTree .avg-fr');print(rows.all_text_contents());assert rows.count()==4 and '重逢' in rows.nth(1).inner_text()
        rows.nth(1).click();page.wait_for_function("()=>{const b=document.querySelector('#avgBlocks');return b&&(b.innerText.includes('山下')||b.innerHTML.includes('山下'));}",timeout=4000)
        print('PASS 长段不切分、新旧中文指令、手动及背景分段和跳转')
        summary=page.evaluate(r"""async()=>{
            const doc=structuredClone(MW.S.doc),path='分段往返';doc.meta.name=path;
            await MW.api.save(path,doc);const saved=(await MW.api.load(path)).doc;
            const clean={...doc,rgl:doc.rgl.split('\n').filter(l=>!l.startsWith('# mw-fragment')).join('\n')};
            const baseline=await MW.api.compile(clean);
            return [MW.CommandZh.showScript(saved.rgl),baseline.timeline.totalFrames,MW.S.tl.totalFrames];
        }""")
        assert '<AVG分段>:重逢' in summary[0] and '<背景>:white' in summary[0] and summary[1]==summary[2],summary
        print('PASS 分段保存、重开、零额外帧')
        cases=[
            ('[KP]:第一句\n'*35,1),
            ('#s 早晨\n<background>:white\n[KP]:早\n#s 夜晚\n<background>:black\n[KP]:晚',2),
            ('# mw-fragment 自定\n<background>:white\n# mw-fragment 自定2\n<background>:black\n[KP]:对话',1),
            ('<background>:white\n<background>:black\n[KP]:对话\n# mw-fragment 结尾',1),
        ]
        for rgl,count in cases:
            page.evaluate('async rgl=>{await MW.applyRgl(rgl);MW.AVG.enter()}',rgl)
            assert loc('#avgTree .avg-fr').count()==count,(rgl,loc('#avgTree .avg-fr').all_text_contents())
        mode('pro')
        print('PASS 无背景长剧本、跨章节背景、连续标记和结尾标记边界')
        for skin in ['echo','macos','studio']:
            page.evaluate('skin=>MW.Skin.use(skin,{save:false})',skin)
            for theme in ['light','dark']:
                page.evaluate('theme=>MW.Skin.setTheme(theme)',theme)
                page.wait_for_timeout(150)
                assert loc('#proQuick button').all_text_contents()==['剧本对照','时间轴模式','完全预览']
                loc('[data-pro=timeline]').click()
                assert not loc('#library').is_visible() and loc('#inspector').is_visible()
                loc('[data-pro=stage]').click()
                assert not loc('#timelineWrap').is_visible() and loc('#playBtn').is_visible()
                page.keyboard.press('Escape');loc('[data-pro=script]').click()
        page.evaluate("MW.Skin.use('echo',{save:false})")
        page.evaluate("MW.Skin.setTheme('dark')")
        print('PASS 三套皮肤、深浅色下的三种专业视图')
        assert not errors,errors
    except Exception:
        snap('fail');print('errors',errors);print(loc('body').inner_text()[:490]);raise

with socket.socket() as sock:
    sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
url=f'http://127.0.0.1:{port}/'
with tempfile.TemporaryDirectory(prefix='views-',dir=TMP) as projects:
    proc=subprocess.Popen([str(SERVER),'--port',str(port),'--frontend',str(FRONT),'--projects',projects],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
    try:
        for _ in range(100):
            try:
                with urlopen(url,timeout=1):break
            except OSError:time.sleep(.1)
        subprocess.run(['node','tools/test_command_zh.mjs',str(port)],cwd=ROOT,check=True)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel='msedge',headless=True)
            test(browser.new_page(viewport={'width':1440,'height':900}),url)
            browser.close()
    finally:
        proc.terminate();proc.wait(timeout=8)
