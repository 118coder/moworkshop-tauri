"""第四十五轮 UI/交互回归：素材库精简、演出台精简、容器时间轴 AE 风格逐属性关键帧、
调整图层（统一调色/特效）与内置模板填充。使用独立临时工程目录，不触碰用户工程。"""
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend

SERVER = default_server(ROOT)
FRONT = default_frontend(ROOT)


def start_server(projects):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen(
        [str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
    )
    url = f'http://127.0.0.1:{port}/'
    for _ in range(120):
        try:
            urlopen(url, timeout=1).close()
            return proc, url
        except OSError:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError('测试服务未就绪')


def idle(page, ms=250):
    page.wait_for_timeout(ms)


def test_material_library(page):
    ev = page.evaluate
    info = ev("""()=>({
      tabs:[...document.querySelectorAll('#libTabs .lib-tab')].map(b=>b.textContent.trim()),
      hud:!!document.querySelector('.stage-hud'), hint:!!document.querySelector('#stageHint'),
      grain:!!document.querySelector('.stage-grain'), corners:document.querySelectorAll('.stage-corner').length
    })""")
    assert info['tabs'][0] == '当前图层使用预览', info
    assert '特效箱子' in info['tabs'] and '风格' not in info['tabs'], info
    assert not info['hud'] and not info['hint'] and not info['grain'] and info['corners'] == 0, ('演出台应按 AE 预览区精简', info)

    # 角色总立绘：折叠长条列表 + 展开后的头像网格，且不再有快速插入
    ev("()=>{MW.S.ui.libTab='cast';MW.Panels.renderLibrary();}")
    page.wait_for_selector('#libBody .cast-card.cast-tree')
    body = page.locator('#libBody').inner_text()
    assert '角色总立绘' in body and '快速插入' not in body and '一句台词' not in body, body[:200]
    assert page.locator('#libBody [data-act="insert-dialog"],#libBody [data-act="insert-narr"]').count() == 0
    card = page.locator('#libBody .cast-card.cast-tree').first
    assert card.locator('.cast-variants').is_hidden()
    card.locator('.cast-toggle').click()
    idle(page, 160)
    assert card.locator('.cast-variants').is_visible()
    assert card.locator('.cast-vars .var-dot').count() >= 1
    assert page.locator('#libBody .cast-tree .cast-var .cast-var-face').count() >= 1

    # 场景：无镜头与天气；特效箱子：有镜头与天气、无对话框设计、有常驻演出特效
    ev("()=>{MW.S.ui.libTab='scene';MW.Panels.renderLibrary();}")
    assert page.locator('#libBody [data-lib-sec="scene-quick"]').count() == 0
    assert '镜头与天气' not in page.locator('#libBody').inner_text()
    ev("()=>{MW.S.ui.libTab='style';MW.Panels.renderLibrary();}")
    page.wait_for_selector('#libBody .perf-fx-card')
    st = ev("""()=>({
      sections:[...document.querySelectorAll('#libBody [data-lib-sec]')].map(x=>x.dataset.libSec),
      dialog:!!document.querySelector('#libBody [data-sw-dialog]'),
      perf:document.querySelectorAll('#libBody .perf-fx-card').length,
      quick:!!document.querySelector('#libBody [data-lib-sec="style-quick"] [data-act="insert-weather"]')
    })""")
    assert 'style-quick' in st['sections'] and 'style-perf' in st['sections'] and st['quick'], st
    assert st['dialog'] is False and st['perf'] >= 1, st

    # 音频：去除重复「音频素材」二级标题，直接分背景音乐/音效
    ev("()=>{MW.S.ui.libTab='audio';MW.Panels.renderLibrary();}")
    au = ev("""()=>({
      root:!!document.querySelector('#libBody [data-lib-sec="audio-root"]'),
      titles:[...document.querySelectorAll('#libBody .lib-sec-toggle .t')].map(x=>x.textContent),
      bgm:!!document.querySelector('#libBody [data-lib-sec="audio-bgm"]'),
      sfx:!!document.querySelector('#libBody [data-lib-sec="audio-sfx"]')
    })""")
    assert au['root'] is False and au['bgm'] and au['sfx'], au
    assert '背景音乐' in au['titles'] and '音效' in au['titles'], au

    # 图层：顶部页签已更名
    ev("()=>{MW.S.ui.libTab='layers';MW.Panels.renderLibrary();}")
    assert page.locator('#libBody [data-lib-sec="layers-now"] .t').inner_text() == '当前图层使用预览'
    print('PASS 素材库精简 + 演出台精简', flush=True)


def test_persistent_effect_insert(page):
    ev = page.evaluate
    ev("()=>{MW.S.ui.libTab='style';MW.Panels.renderLibrary();}")
    page.wait_for_selector('#libBody .perf-fx-card')
    before = ev("()=>MW.lines().slice()")
    page.locator('#libBody .perf-fx-card').first.click()
    page.wait_for_function(f"()=>MW.lines().length>{len(before)}", timeout=10000)
    after = ev("()=>MW.lines().slice()")
    added = [x for x in after if x not in before]
    assert added and added[0].startswith('<fx:'), added
    print('PASS 特效箱子 · 演出特效可插入当前句', flush=True)


def test_ae_timeline_and_adjustment(page):
    ev = page.evaluate
    ev("async()=>{await MW.setMode('stage');await MW.Composer.enter();}")
    page.wait_for_function("()=>MW.Composer.active && document.querySelector('#composer [data-cm=rackGo]')", timeout=12000)

    # 容器界面内置模板填充（第 59 轮起模板只在左侧「系统容器」分类显示）
    ev("()=>MW.Composer.run('page:rack')")
    page.locator('#cmRack [data-cm="rackGroup:系统"]').click()
    page.wait_for_selector('#cmRack .cr-template-card')
    assert page.locator('#cmRack .cr-template-card').count() >= 8
    tpl_name = page.locator('#cmRack .cr-template-card').first.locator('b').inner_text()
    page.locator('#cmRack .cr-template-card').first.click()
    # 第 52 轮起首页打开模板先弹出「模板预览与容器替换」弹窗，点击「打开到演出台」后载入。
    page.wait_for_selector('#cmTemplateModal [data-tp="apply"]', timeout=10000)
    page.locator('#cmTemplateModal [data-tp="apply"]').click()
    page.wait_for_function(f"()=>MW.Composer.doc.name==={tpl_name!r} && MW.Composer.doc.layers.length>1", timeout=10000)
    assert page.evaluate("()=>MW.Composer.doc.layers.filter(MW.Containers.isSlot).length") >= 2

    # 进入编辑时间轴
    ev("()=>MW.Composer.run('page:edit')")
    page.wait_for_selector('#cmTracks .cm-row')
    page.locator('#cmTracks .cm-expand').first.click()
    page.wait_for_selector('#cmTracks .cm-prop-row')
    names = ev("()=>[...document.querySelectorAll('#cmTracks .cm-prop-row .cm-prop-name')].map(x=>x.textContent)")
    for want in ('位置 X', '位置 Y', '缩放 %', '旋转 °', '不透明度 %'):
        assert want in names, (want, names)
    layer_id = ev("()=>+document.querySelector('#cmTracks .cm-prop-row').dataset.owner")

    # 小时钟开启位置 X 轨道，在第 30 帧改值，验证插值与点
    row = page.locator('#cmTracks .cm-prop-row').first
    row.locator('.cm-stopwatch').click()
    page.wait_for_function(f"()=>!!MW.Composer.doc.layers.find(l=>l.id==={layer_id})?.extra?.animTracks?.x", timeout=8000)
    end_frame = ev(f"()=>{{const l=MW.Composer.doc.layers.find(x=>x.id==={layer_id});return Math.max(1, Math.min(30, l.b-1));}}")
    mid_frame = max(1, end_frame // 2)
    page.locator('#cmFrame').fill(str(end_frame))
    page.locator('#cmFrame').dispatch_event('change')
    idle(page, 150)
    inp = page.locator('#cmTracks .cm-prop-row').first.locator('.cm-prop-val')
    inp.fill('300')
    inp.press('Enter')
    page.wait_for_function(f"()=>(MW.Composer.doc.layers.find(l=>l.id==={layer_id})?.extra?.animTracks?.x?.keys||[]).length>=2", timeout=8000)
    track = ev(f"""()=>{{
      const l=MW.Composer.doc.layers.find(l=>l.id==={layer_id});
      return {{keys:l.extra.animTracks.x.keys,pm:MW.SceneEngine.pose(l,{mid_frame}).x,pe:MW.SceneEngine.pose(l,{end_frame}).x,dots:document.querySelectorAll('#cmTracks .cm-prop-row .cm-prop-dot').length}};
    }}""")
    assert len(track['keys']) == 2 and track['keys'][-1]['v'] == 300 and track['keys'][-1]['t'] == end_frame, track
    assert 300 < track['pm'] < 960 and track['pe'] == 300, track
    assert track['dots'] >= 2, track

    # 逐属性轨道随 compose 数据往返，旧字段结构保持
    rt = ev(f"""()=>{{
      const line=MW.SceneEngine.encode(MW.Composer.doc);
      const d=MW.SceneEngine.decode(line);
      const c=d.layers.find(l=>l.id==={layer_id});
      return {{ok:!!c?.extra?.animTracks?.x?.keys?.length,hasKeys:Array.isArray(c?.keys)&&c.keys.length>=1}};
    }}""")
    assert rt['ok'] and rt['hasKeys'], rt

    # 点轨道上的关键帧点能跳帧
    page.locator('#cmTracks .cm-prop-row .cm-prop-dot').last.click()
    idle(page, 160)
    assert ev("()=>MW.Composer.head") == end_frame, ev("()=>MW.Composer.head")

    # 关闭小时钟：删除独立轨道并冻结当前值
    page.locator('#cmTracks .cm-prop-row').first.locator('.cm-stopwatch').click()
    page.wait_for_function(f"()=>!MW.Composer.doc.layers.find(l=>l.id==={layer_id})?.extra?.animTracks?.x", timeout=8000)
    frozen = ev(f"()=>{{const l=MW.Composer.doc.layers.find(l=>l.id==={layer_id});return l.keys.map(k=>k.x)}}")
    assert len(set(frozen)) == 1, frozen

    # 调整图层：新创建时为空图层（无内置预设参数），需由用户自行挂载效果；编码往返与旧版非空参数兼容渲染
    ev("()=>MW.Composer.run('adjustLayer')")
    page.wait_for_function("()=>MW.Composer.layer?.fx==='adjust.layer'", timeout=8000)
    adj = ev("""()=>{const l=MW.Composer.layer;return {
      id:l.id,type:l.type,fx:l.fx,target:l.target,p:l.p,
      fields:[...document.querySelectorAll('#cmControls [data-param]')].map(x=>x.dataset.param)
    }}""")
    assert adj['type'] == '效果' and adj['fx'] == 'adjust.layer' and adj['target'] == 0, adj
    assert adj['fields'] == [], adj
    ev("()=>MW.Composer.run('adjust:color.exposure')")
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.exposure'", timeout=8000)
    exp = page.locator('#cmControls [data-param=value]')
    exp.fill('1')
    exp.press('Enter')
    idle(page, 160)
    rt2 = ev(f"""()=>{{const line=MW.SceneEngine.encode(MW.Composer.doc);const d=MW.SceneEngine.decode(line);const l=d.layers.find(x=>x.fx==='adjust.layer');const fx=d.layers.find(x=>x.fx==='color.exposure'&&x.target==={adj['id']});return {{ok:!!l,target:l?.target,fxOk:!!fx,val:fx?.p?.value}}}}""")
    assert rt2['ok'] and rt2['target'] == 0 and rt2['fxOk'] and rt2['val'] == '1', rt2
    pix = ev("""()=>{
      const line='<compose>:name=adjtest,time=(0,10),data={"版本":2,"schemaVersion":2,"帧率":30,"图层":[{"编号":1,"名称":"bg","类型":"场景","素材":"bg:street","入点":0,"出点":10,"关键帧":[[0,960,540,100,0,100,"平滑"]],"参数":{}}]}';
      const base=MW.SceneEngine.decode(line), adj=structuredClone(base);
      adj.layers.push({id:2,uid:'u2',parent:0,type:'效果',name:'调整图层',src:'',fx:'adjust.layer',target:0,off:false,hidden:false,lock:false,flip:false,flipKeys:[],blend:'正常',a:0,b:10,p:{hue:'0',saturation:'0',exposure:'0',contrast:'100',blur:'0',glow:'0'},keys:[MW.SceneEngine.numKey(0)],extra:{}});
      const draw=d=>{const c=document.createElement('canvas');c.width=1920;c.height=1080;const g=c.getContext('2d');MW.SceneEngine.render(g,d,0,false,'test');return [...g.getImageData(960,540,1,1).data];};
      return {base:draw(base),adj:draw(adj)};
    }""")
    assert pix['base'] != pix['adj'], pix
    print('PASS 容器时间轴 AE 逐属性关键帧 + 调整图层 + 内置模板填充', flush=True)


def run():
    TMP = ROOT / '.build-tmp'
    TMP.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round45-', dir=TMP) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1600, 'height': 1000})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(12000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_function('()=>!!(window.MW?.S.ready && MW.S.doc && MW.S.tl?.segments?.length)')
                if page.locator('#modalRoot.open').count():
                    page.locator('#modalRoot button').last.click()
                test_material_library(page)
                test_persistent_effect_insert(page)
                test_ae_timeline_and_adjustment(page)
                assert not errors, errors[:8]
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()


if __name__ == '__main__':
    try:
        run()
    except Exception as exc:
        print(f'FAIL round45_ui_ae: {exc}', flush=True)
        raise
