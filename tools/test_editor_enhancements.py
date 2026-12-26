"""当前编辑器增强回归：
1. 绿色交互线改为矩形框 + 四角手柄；
2. 画布右键“适配画布大小”（contain + 居中）；
3. 透明视频导出图层勾选（背景默认不勾选）；
4. 10 角色 Am1–Am10 / 8 常驻立绘 AmS1–AmS8 / 8 常驻气泡 BbS1–BbS8 的时间轴与舞台渲染。
"""
import os, re, socket, subprocess, tempfile, time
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
OUT = Path(os.environ['MW_TEST_OUT']) if os.getenv('MW_TEST_OUT') else None
if OUT:
    OUT.mkdir(parents=True, exist_ok=True)


def shot(page, name, locator='#enCanvas'):
    if not OUT:
        return
    try:
        page.locator(locator).screenshot(path=str(OUT / name))
    except Exception:
        page.screenshot(path=str(OUT / name))


def idle(page):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=9000)
    page.wait_for_timeout(180)


def media_green_box_and_fit(page):
    page.evaluate(r'''async()=>{
      await MW.replaceProject(()=>MW.api.sample());
      const doc=MW.S.doc;
      doc.media += `\n适配测试 = Animation(filepath='bai-normal',pos=(100,100),scale=0.5)`;
      await MW.compileNow();
      await MW.setMode('normal');
      await MWEcho.reload();
      MWEcho.open({kind:'media',type:'Animation'});
    }''')
    idle(page)
    page.locator('#echoNormal :text-is("适配测试"):visible').first.click()
    page.wait_for_selector('#cvInner .cv-obj')
    page.wait_for_function('''()=>{const i=document.querySelector('#cvInner .cv-obj img');return i&&i.naturalWidth>0;}''', timeout=9000)
    info = page.evaluate('''()=>{
      const img=document.querySelector('#cvInner .cv-obj img');
      const box=document.querySelector('#ipwLayer .ipw-box');
      const greenLine=document.querySelector('#ipwLayer .ipw-line[data-ipw-line="g0"]');
      const dots=[...document.querySelectorAll('#ipwLayer .ipw-dot[data-ipw="g0"]')].map(x=>x.dataset.p).sort();
      const st=box?getComputedStyle(box):null;
      return {iw:img.naturalWidth,ih:img.naturalHeight,
        box:box?{left:parseFloat(box.style.left),top:parseFloat(box.style.top),width:parseFloat(box.style.width),height:parseFloat(box.style.height),border:st.borderTopWidth}:null,
        greenLine:!!greenLine,dots,
        m:MWEcho.state.media.find(x=>x.name==='适配测试')?.args};
    }''')
    assert info['box'], info
    assert not info['greenLine'], ('绿色交互线应改成方框，不应保留斜线', info)
    assert info['dots'] == ['p1', 'p2', 'p3', 'p4'], info
    assert abs(info['box']['left'] - 100) < .6 and abs(info['box']['top'] - 100) < .6, info
    assert abs(info['box']['width'] - info['iw'] * .5) < 1.5 and abs(info['box']['height'] - info['ih'] * .5) < 1.5, info
    assert info['box']['border'] not in ('0px', 'none'), info
    shot(page, '媒体预览-绿色矩形框.png', '#echoNormal')

    # 画布右键：适配画布大小（contain + 居中）
    cv = page.locator('#enCanvas')
    box = page.evaluate('''()=>{const r=document.querySelector('#cvInner').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};}''')
    page.mouse.click(box['x'], box['y'], button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu [data-act="fitCanvas"]')
    menu_text = page.locator('#ctxRoot .ctx-menu').inner_text()
    assert '适配画布大小' in menu_text, menu_text
    shot(page, '媒体预览-右键适配菜单.png', '#echoNormal')
    page.locator('#ctxRoot .ctx-menu [data-act="fitCanvas"]').click()
    W, H = 1920, 1080
    scale = max(0.01, round(min(W / info['iw'], H / info['ih']), 3))
    pos = [round((W - info['iw'] * scale) / 2), round((H - info['ih'] * scale) / 2)]
    page.wait_for_function('''([s,x,y])=>{const a=MWEcho.state.media.find(m=>m.name==='适配测试')?.args;
      return a&&a.scale!=null&&Math.abs(a.scale-s)<0.0002&&Array.isArray(a.pos)&&Math.abs(a.pos[0]-x)<=1&&Math.abs(a.pos[1]-y)<=1;}''', arg=[scale, pos[0], pos[1]])
    idle(page)
    page.wait_for_function('''([s,x,y])=>{const b=document.querySelector('#ipwLayer .ipw-box');if(!b)return false;
      const a=MWEcho.state.media.find(m=>m.name==='适配测试')?.args;return a&&Math.abs(a.scale-s)<0.0002&&Math.abs(a.pos[0]-x)<=1&&Math.abs(a.pos[1]-y)<=1;}''', arg=[scale, pos[0], pos[1]])
    shot(page, '媒体预览-适配画布大小结果.png', '#enCanvas')
    print('PASS 媒体预览绿色矩形框 + 四角手柄；右键“适配画布大小”按 contain 居中', flush=True)


def movie_layer_dialog(page):
    page.evaluate("()=>MW.Dialogs.openExport('video')")
    page.wait_for_selector('#movieFormat')
    assert page.locator('#movieFormat option[value="mov"]').count() == 0, '透明 MOV 选项应被 MP4 黑白蒙版替代'
    page.select_option('#movieFormat', 'matte')
    page.wait_for_selector('#moviePanel [data-movie-layer="bg"]')
    panel = page.locator('#moviePanel')
    box = panel.locator('[data-transparent]')
    assert box.is_visible(), 'MP4 黑白蒙版应显示图层勾选'
    bg = panel.locator('[data-movie-layer="bg"]')
    assert not bg.is_checked(), '背景必须默认不勾选'
    for key in ['am', 'ams', 'bb', 'bbs', 'subtitle', 'fx']:
        assert panel.locator(f'[data-movie-layer="{key}"]').is_checked(), f'{key} 应默认勾选'
    labels = box.inner_text()
    assert '字幕' in labels and '常驻立绘' in labels and '黑白蒙版' in labels, labels
    if OUT:
        page.screenshot(path=str(OUT / 'MP4黑白蒙版-图层勾选.png'))
    # MP4 + Alpha 蒙版也显示图层；取消 Alpha 隐藏
    page.select_option('#movieFormat', 'mp4')
    assert not box.is_visible(), '普通 MP4 不应显示图层选项'
    page.locator('#movieAlphaExp').check()
    assert box.is_visible(), 'MP4 勾选 Alpha 蒙版后应显示图层选项'
    assert not bg.is_checked(), '背景默认仍不勾选'
    page.locator('#movieAlphaExp').uncheck()
    assert not box.is_visible(), '取消 Alpha 后隐藏'
    # 导出路径：默认留空走工程目录，可自定义/恢复默认；渲染算法与 GPU 高速渲染选项。
    assert page.locator('#movieOutDir').count() == 1 and page.locator('#movieOutDir').input_value() == ''
    assert '默认' in page.locator('#movieOutDir').get_attribute('placeholder')
    assert '工程项目本目录' in page.locator('#movieOutNote').inner_text()
    page.locator('#movieOutDir').fill(r'D:\导出A')
    assert r'D:\导出A' in page.locator('#movieOutNote').inner_text()
    page.locator('#movieOutReset').click()
    assert page.locator('#movieOutDir').input_value() == ''
    page.evaluate("()=>{window.__origPickDir=MW.native.pickDirectory;MW.native.pickDirectory=async()=> 'D:/素材导出';}")
    page.locator('#movieOutBrowse').click()
    page.wait_for_function("()=>document.querySelector('#movieOutDir').value==='D:/素材导出'")
    assert 'D:/素材导出' in page.locator('#movieOutNote').inner_text()
    page.evaluate("()=>{if(window.__origPickDir)MW.native.pickDirectory=window.__origPickDir;}")
    page.locator('#movieOutReset').click()
    assert page.locator('#movieRendererRow').is_visible()
    assert page.locator('#movieHw').is_visible() and 'GPU 高速渲染' in page.locator('#moviePanel').inner_text()
    assert not page.locator('#movieVkCodec').is_visible(), '原生算法不显示 Voukoder 编码项'
    page.select_option('#movieRenderer', 'voukoder')
    assert page.locator('#movieVkCodec').is_visible() and page.locator('#movieVkPreset').is_visible()
    opts = page.locator('#movieVkPreset option').all_inner_texts()
    assert any('通用' in t for t in opts) and any('快速' in t for t in opts), opts
    page.select_option('#movieVkCodec', 'hevc')
    opts2 = page.locator('#movieVkPreset option').all_inner_texts()
    assert any('10bit' in t for t in opts2) and any('动漫' in t for t in opts2), opts2
    page.locator('#movieAlphaExp').check()
    assert page.locator('#movieRendererRow').is_visible() and page.locator('#movieVkCodec').is_visible() and page.locator('#movieVkPreset').is_visible(), 'Alpha 蒙版导出支持保留 Voukoder 渲染选项'
    page.locator('#movieAlphaExp').uncheck()
    assert page.locator('#movieRendererRow').is_visible()
    page.select_option('#movieRenderer', 'echo')
    page.evaluate("()=>MW.closeModal&&MW.closeModal()")
    page.wait_for_timeout(150)
    print('PASS 透明导出图层勾选：背景默认不勾选，MP4黑白蒙版 / Alpha 蒙版显示，普通 MP4 隐藏且无 MOV 选项', flush=True)


def full_tracks(page):
    """展开全轨道（层级普通轨道默认折叠分组）。"""
    btn = page.locator('#tlModeSeg button[data-tl="pro"]')
    if btn.count():
        btn.click()
    page.wait_for_function("()=>MW.S.ui.timelineMode==='pro'")
    page.wait_for_timeout(120)


def many_layers_timeline(page):
    page.evaluate(r'''async()=>{
      await MW.replaceProject(()=>MW.api.sample());
      const doc=MW.S.doc;
      const names=['甲','乙','丙','丁','戊','己','庚','辛','壬','癸'];
      let media='', chars='Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate';
      for(let i=0;i<names.length;i++){
        const n=names[i];
        media+=`\nA${i+1} = Animation(filepath='bai-normal',pos=(${40+i*60},20))`;
        chars+=`\n${n}\tdefault\tA${i+1}\tNA\tNA\t0\t0`;
      }
      for(let i=1;i<=8;i++){
        media+=`\nS${i} = Animation(filepath='hei-normal',pos=(${200+i*50},420))`;
        media+=`\nB${i} = Bubble(filepath='empty',pos=(${100+i*30},100))`;
      }
      doc.media += media;
      doc.chars = chars;
      doc.config.zorder=['BG2','BG1','Am3','Am2','Am1','AmS','Bb','BbS'];
      let rgl='';
      for(let i=1;i<=8;i++) rgl+=`<animation>:S${i}\n`;
      for(let i=1;i<=8;i++) rgl+=`<bubble>:B${i}("","")\n`;
      rgl+=`[${names.join(',')}]:十人同屏`;
      doc.rgl = rgl;
      await MW.compileNow();
    }''')
    idle(page)
    info = page.evaluate('''()=>{
      const seg=MW.S.tl.segments.find(s=>s.dialogue&&String(s.dialogue.text||'').includes('十人同屏')&&s.frames>0);
      if(!seg)throw Error('找不到十人同屏段');
      const spLayers={}, bbLayers={};
      for(const s of seg.scene.sprites){ (s.persistent?spLayers:spLayers)[s.name]=s.layer; }
      for(const b of seg.scene.bubbles) bbLayers[b.media]=b.layer;
      return {start:seg.start+1, spLayers, bbLayers,
        spCount:seg.scene.sprites.filter(s=>!s.persistent).length,
        persistent:seg.scene.sprites.filter(s=>s.persistent).length,
        bubbles:seg.scene.bubbles.filter(b=>b.persistent).length};
    }''')
    for i, name in enumerate(['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']):
        assert info['spLayers'][name] == f'Am{i+1}', (name, info['spLayers'])
    for i in range(1, 9):
        assert info['spLayers'][f'S{i}'] == f'AmS{i}', info['spLayers']
        assert info['bbLayers'][f'B{i}'] == f'BbS{i}', info['bbLayers']
    assert info['spCount'] == 10 and info['persistent'] == 8 and info['bubbles'] == 8, info

    page.evaluate("async()=>{await MW.setMode('pro');}")
    full_tracks(page)
    page.wait_for_selector('#tlLanes [data-lane="layer:Am10"]', timeout=9000)
    lanes = page.evaluate("[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].map(x=>x.dataset.lane)")
    for key in ['layer:Am1', 'layer:Am10', 'layer:AmS1', 'layer:AmS8', 'layer:BbS1', 'layer:BbS8']:
        assert key in lanes, (key, lanes)

    # 舞台绘制：10 动态 + 8 常驻立绘都进入同一帧
    page.evaluate('''()=>{
      const seg=MW.S.tl.segments.find(s=>s.dialogue&&String(s.dialogue.text||'').includes('十人同屏')&&s.frames>0);
      MW.Stage.prepareSeg(seg);
    }''')
    page.evaluate('''async()=>{
      for(let k=0;k<80;k++){
        const a=MW.Stage.compositeTools.getImage('bai-normal'),b=MW.Stage.compositeTools.getImage('hei-normal');
        if(a?.ready&&a.img?.naturalWidth&&b?.ready&&b.img?.naturalWidth)return true;
        await new Promise(r=>setTimeout(r,50));
      }
      throw Error('立绘未加载');
    }''')
    draws = page.evaluate('''()=>{
      const seg=MW.S.tl.segments.find(s=>s.dialogue&&String(s.dialogue.text||'').includes('十人同屏')&&s.frames>0);
      const dest=document.createElement('canvas');dest.width=480;dest.height=270;
      const proto=CanvasRenderingContext2D.prototype,di=proto.drawImage;
      const counts={bai:0,hei:0};
      try{
        proto.drawImage=function(img,...a){
          const src=String(img&&img.src||'');
          if(this.canvas!==dest&&this.canvas.width===480&&this.canvas.height===270){
            if(/bai-normal/.test(src))counts.bai++;
            if(/hei-normal/.test(src))counts.hei++;
          }
          return di.apply(this,[img,...a]);
        };
        MW.Stage.proof(dest,MW.S.doc,MW.S.tl,seg.start+1);
      }finally{proto.drawImage=di;}
      return counts;
    }''')
    # 动态立绘每槽 1 次 = 10；常驻立绘每槽 1 次 = 8（含重叠/透明都不漏）
    assert draws['bai'] >= 10 and draws['hei'] >= 8, draws
    shot(page, '时间轴-扩展图层轴.png', '#tlScroll')
    # 透明/蒙版导出对话框：出现逐槽位勾选，组关闭时槽位禁用
    page.evaluate("()=>MW.Dialogs.openExport('video')")
    page.wait_for_selector('#movieFormat')
    page.select_option('#movieFormat', 'matte')
    page.wait_for_selector('#movieSlotDetails:not([hidden])')
    assert page.locator('#movieSlotList [data-movie-layer="am10"]').count() == 1
    assert page.locator('#movieSlotList [data-movie-layer="ams1"]').count() == 1
    assert page.locator('#movieSlotList [data-movie-layer="bbs8"]').count() == 1
    assert page.locator('#movieSlotList [data-movie-layer="bbs8"]').is_checked()
    page.locator('#moviePanel [data-movie-layer="ams"]').uncheck()
    assert page.locator('#movieSlotList [data-movie-layer="ams1"]').is_disabled()
    page.locator('#moviePanel [data-movie-layer="ams"]').check()
    assert page.locator('#movieSlotList [data-movie-layer="ams1"]').is_enabled()
    page.evaluate("()=>MW.closeModal&&MW.closeModal()")
    page.wait_for_timeout(120)
    print('PASS 10 角色 Am1–Am10 + 8 常驻立绘 AmS1–AmS8 + 8 常驻气泡 BbS1–BbS8 编译/时间轴/舞台绘制 + 逐槽位导出勾选', flush=True)


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=pro&shot=enhance'
    with tempfile.TemporaryDirectory(prefix='enhance-', dir=TMP) as projects:
        proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                                cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(120):
                try:
                    urlopen(url, timeout=1).close()
                    break
                except OSError:
                    time.sleep(.1)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(9000)
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{MW.Skin.use('echo',{save:false});MW.Skin.setTheme('light');}")
                media_green_box_and_fit(page)
                movie_layer_dialog(page)
                many_layers_timeline(page)
                assert not errors, errors
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()


if __name__ == '__main__':
    run()
