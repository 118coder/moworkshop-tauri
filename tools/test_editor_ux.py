# -*- coding: utf-8 -*-
"""编辑器 UX 回归（隔离临时服务 / 临时工程 / 本机 Edge）：

1. 10 动态立绘 + 8 常驻立绘 + 8 常驻气泡的时间轴图层轴：
   - 默认仍展示全部已用图层轨道（兼容既有验收）；
   - 工具栏图层控制可隐藏常驻辅助层、只看某一层，并持久化到 localStorage；
   - 左栏图层名显示分组提示，可点击按钮/名称切换只看该层。
2. 画布适配：
   - CanvasFit.cover 为铺满 + 居中、3 位小数；
   - 右键菜单保留“适配画布大小”（contain），新增“填充画布大小”（cover）；
   - 适配前位置只存在会话状态，可“恢复适配前位置”，撤销后清空。
3. 素材库“图层”页为立绘 / 气泡显示槽位徽标（Am1…Am10 / AmS1…AmS8 / BbS1…BbS8）。
"""
import math
import os
import socket
import subprocess
import tempfile
import time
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

LAYER_PROJECT_JS = r'''async()=>{
  await MW.replaceProject(()=>MW.api.sample());
  const doc=MW.S.doc;
  const names=['甲','乙','丙','丁','戊','己','庚','辛','壬','癸'];
  let media='', chars='Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate';
  for(let i=0;i<names.length;i++){
    const n=names[i];
    media+=`\nA${i+1} = Animation(filepath='liu-normal',pos=(${40+i*60},20))`;
    chars+=`\n${n}\tdefault\tA${i+1}\tNA\tNA\t0\t0`;
  }
  for(let i=1;i<=8;i++){
    media+=`\nS${i} = Animation(filepath='cui-normal',pos=(${200+i*50},420))`;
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
}'''


def idle(page):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=9000)
    page.wait_for_timeout(180)


def js_round(v):
    return math.floor(v + 0.5)


def round_js(v, digits=3):
    # 与 CanvasFit 里 Math.round(n * 10^digits) / 10^digits 一致（正数场景）
    p = 10 ** digits
    return math.floor(v * p + 0.5) / p


def shot(page, name, locator='#echoNormal'):
    if not OUT:
        return
    try:
        page.locator(locator).screenshot(path=str(OUT / name))
    except Exception:
        page.screenshot(path=str(OUT / name))


def canvas_fit_cover_and_restore(page):
    page.evaluate(r'''async()=>{
      await MW.replaceProject(()=>MW.api.sample());
      const doc=MW.S.doc;
      doc.media += `\nUX适配 = Animation(filepath='liu-normal',pos=(100,100),scale=0.5)`;
      await MW.compileNow();
      await MW.setMode('normal');
      await MWEcho.reload();
      MWEcho.open({kind:'media',type:'Animation'});
    }''')
    idle(page)
    page.locator('#echoNormal :text-is("UX适配"):visible').first.click()
    page.wait_for_selector('#cvInner .cv-obj')
    page.wait_for_function("()=>{const i=document.querySelector('#cvInner .cv-obj img');return i&&i.naturalWidth>0;}", timeout=9000)
    info = page.evaluate('''()=>{
      const img=document.querySelector('#cvInner .cv-obj img');
      return {iw:img.naturalWidth,ih:img.naturalHeight};
    }''')
    iw, ih = info['iw'], info['ih']
    assert iw > 0 and ih > 0, info

    # 纯函数：cover 铺满 + 居中、3 位小数
    pure = page.evaluate('()=>MW.CanvasFit.cover(1920,1080,1000,500)')
    assert abs(pure['scale'] - 2.16) < 1e-9, pure
    assert list(pure['pos']) == [-120, 0], pure
    rounded = page.evaluate('()=>MW.CanvasFit.cover(1920,1080,1400,500)')
    assert rounded['scale'] == 2.16 and list(rounded['pos']) == [-552, 0], rounded

    # 打开右键菜单：既有 contain + 新增 cover，尚未适配前不显示恢复项
    box = page.evaluate("()=>{const r=document.querySelector('#cvInner').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};}")
    page.mouse.click(box['x'], box['y'], button='right')
    page.wait_for_selector('#echoNormal .en-menu [data-act="fitCover"]')
    menu_text = page.locator('#echoNormal .en-menu').inner_text()
    assert '适配画布大小' in menu_text and '填充画布大小' in menu_text, menu_text
    assert '恢复适配前位置' not in menu_text, menu_text

    # 填充画布大小（cover）
    page.locator('#echoNormal .en-menu [data-act="fitCover"]').click()
    W, H = 1920, 1080
    cover_scale = max(0.01, round_js(max(W / iw, H / ih), 3))
    cover_pos = [js_round((W - iw * cover_scale) / 2), js_round((H - ih * cover_scale) / 2)]
    page.wait_for_function('''([s,x,y])=>{const a=MWEcho.state.media.find(m=>m.name==='UX适配')?.args;
      return a&&a.scale!=null&&Math.abs(a.scale-s)<0.0002&&Array.isArray(a.pos)&&Math.abs(a.pos[0]-x)<=1&&Math.abs(a.pos[1]-y)<=1;}''',
                           arg=[cover_scale, cover_pos[0], cover_pos[1]])
    idle(page)
    saved = page.evaluate("()=>MWEcho.state.fitRestore && MWEcho.state.fitRestore['UX适配']")
    assert saved and saved['pos'] == [100, 100] and abs(saved['scale'] - 0.5) < 1e-9, saved
    shot(page, 'ux-画布填充结果.png', '#enCanvas')

    # 恢复适配前位置
    page.mouse.click(box['x'], box['y'], button='right')
    page.wait_for_selector('#echoNormal .en-menu [data-act="fitRestore"]')
    assert '恢复适配前位置' in page.locator('#echoNormal .en-menu').inner_text()
    page.locator('#echoNormal .en-menu [data-act="fitRestore"]').click()
    page.wait_for_function('''()=>{const a=MWEcho.state.media.find(m=>m.name==='UX适配')?.args;
      return a&&a.scale!=null&&Math.abs(a.scale-0.5)<0.0002&&Array.isArray(a.pos)&&Math.abs(a.pos[0]-100)<=1&&Math.abs(a.pos[1]-100)<=1;}''')
    idle(page)
    assert not page.evaluate("()=>MWEcho.state.fitRestore && MWEcho.state.fitRestore['UX适配']")

    # 先执行 contain（适配），再撤销：会话恢复点应清空，菜单不再提供恢复
    page.mouse.click(box['x'], box['y'], button='right')
    page.wait_for_selector('#echoNormal .en-menu [data-act="fitCanvas"]')
    page.locator('#echoNormal .en-menu [data-act="fitCanvas"]').click()
    contain_scale = max(0.01, round_js(min(W / iw, H / ih), 3))
    contain_pos = [js_round((W - iw * contain_scale) / 2), js_round((H - ih * contain_scale) / 2)]
    page.wait_for_function('''([s,x,y])=>{const a=MWEcho.state.media.find(m=>m.name==='UX适配')?.args;
      return a&&a.scale!=null&&Math.abs(a.scale-s)<0.0002&&Array.isArray(a.pos)&&Math.abs(a.pos[0]-x)<=1&&Math.abs(a.pos[1]-y)<=1;}''',
                           arg=[contain_scale, contain_pos[0], contain_pos[1]])
    idle(page)
    assert page.evaluate("()=>!!(MWEcho.state.fitRestore && MWEcho.state.fitRestore['UX适配'])")
    page.evaluate('()=>MW.undo()')
    page.wait_for_function('''()=>{const a=MWEcho.state.media.find(m=>m.name==='UX适配')?.args;
      return a&&a.scale!=null&&Math.abs(a.scale-0.5)<0.0002&&Array.isArray(a.pos)&&Math.abs(a.pos[0]-100)<=1&&Math.abs(a.pos[1]-100)<=1;}''')
    idle(page)
    assert page.evaluate("()=>Object.keys(MWEcho.state.fitRestore || {}).length") == 0
    page.mouse.click(box['x'], box['y'], button='right')
    page.wait_for_selector('#echoNormal .en-menu [data-act="fitCanvas"]')
    menu_text = page.locator('#echoNormal .en-menu').inner_text()
    assert '恢复适配前位置' not in menu_text, menu_text
    print('PASS 画布 cover 填充 / 恢复适配前位置 / 撤销后清空恢复点', flush=True)


def panels_layers_slots(page):
    page.evaluate("async()=>{await MW.setMode('pro');}")
    page.wait_for_selector('#libTabs [data-tab="layers"]', timeout=9000)
    page.evaluate('''()=>{
      const seg=MW.S.tl.segments.find(s=>s.dialogue&&String(s.dialogue.text||'').includes('十人同屏')&&s.frames>0);
      if(!seg) throw Error('找不到十人同屏段');
      MW.seekFrame(seg.start+1);
      MW.selectLine(seg.line,{seek:false});
      MW.emit('selection');
    }''')
    page.locator('#libTabs [data-tab="layers"]').click()
    page.wait_for_selector('#libBody [data-layer-slot="AmS1"]', timeout=9000)
    slots = page.evaluate("[...document.querySelectorAll('#libBody [data-layer-slot]')].map(x=>x.dataset.layerSlot)")
    for i in range(1, 11):
        assert f'Am{i}' in slots, (f'Am{i}', slots)
    for i in range(1, 9):
        assert f'AmS{i}' in slots, (f'AmS{i}', slots)
        assert f'BbS{i}' in slots, (f'BbS{i}', slots)
    badge_texts = page.locator('#libBody [data-layer-slot]').all_text_contents()
    assert 'AmS1' in badge_texts and 'BbS1' in badge_texts and 'Am10' in badge_texts, badge_texts
    rows = page.evaluate("[...document.querySelectorAll('#libBody [data-layer-slot]')].map(x=>x.closest('.audio-item')?.innerText||'')")
    assert rows and all(r.strip() for r in rows), rows
    shot(page, 'ux-图层槽位徽标.png', '#library')
    print('PASS 图层面板显示 Am1–Am10 / AmS1–AmS8 / BbS1–BbS8 槽位徽标', flush=True)


def full_tracks(page):
    """展开全轨道（层级普通轨道默认折叠分组）。"""
    btn = page.locator('#tlModeSeg button[data-tl="pro"]')
    if btn.count():
        btn.click()
    page.wait_for_function("()=>MW.S.ui.timelineMode==='pro'")
    page.wait_for_timeout(120)


def timeline_layer_modes(page):
    page.evaluate("async()=>{await MW.setMode('pro');}")
    full_tracks(page)
    page.wait_for_selector('#tlLanes [data-lane="layer:Am10"]', timeout=9000)
    page.wait_for_function("()=>!document.querySelector('#tlLayerMode').hidden && document.querySelectorAll('#tlLayerMode option').length>3")
    lanes = page.evaluate("[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].map(x=>x.dataset.lane)")
    layer_lanes = [x for x in lanes if x.startswith('layer:')]
    for key in ['layer:Am1', 'layer:Am10', 'layer:AmS1', 'layer:AmS8', 'layer:BbS1', 'layer:BbS8']:
        assert key in layer_lanes, (key, layer_lanes)
    assert len(layer_lanes) >= 26, layer_lanes
    # 图层名分组提示
    assert '动态立绘' in page.locator('#tlGutter .lane-label[data-layer-key="Am1"]').get_attribute('title')
    assert '常驻立绘' in page.locator('#tlGutter .lane-label[data-layer-key="AmS1"]').get_attribute('title')
    assert '常驻气泡' in page.locator('#tlGutter .lane-label[data-layer-key="BbS1"]').get_attribute('title')
    assert page.locator('#tlGutter [data-layer-key="AmS1"]').get_attribute('data-layer-group') == 'persistent-sprite'
    assert page.locator('#tlGutter [data-layer-key="BbS1"]').get_attribute('data-layer-group') == 'persistent-bubble'

    sel = page.locator('#tlLayerMode')
    assert sel.is_visible()
    options = sel.locator('option').all_text_contents()
    assert any('全部图层' in t for t in options) and any('隐藏辅助层' in t for t in options), options
    assert any('只看 Am1' in t for t in options), options

    # hide：隐藏常驻辅助层，保留动态角色立绘与对话气泡
    sel.select_option('hide')
    page.wait_for_function("()=>![...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].some(x=>/^layer:(AmS|BbS)/.test(x.dataset.lane))")
    assert page.evaluate("()=>localStorage.getItem('mw.tlLayerMode')") == 'hide'
    lanes_hide = page.evaluate("[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].map(x=>x.dataset.lane)")
    assert 'layer:Am1' in lanes_hide and 'layer:Am10' in lanes_hide, lanes_hide
    assert not any(x.startswith('layer:AmS') or x.startswith('layer:BbS') for x in lanes_hide), lanes_hide
    assert 'main' in lanes_hide or 'chapter' in lanes_hide, lanes_hide

    # focus：只看一层
    sel.select_option('focus:Am1')
    page.wait_for_function("()=>{const l=[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].map(x=>x.dataset.lane).filter(x=>x.startsWith('layer:'));return l.length===1&&l[0]==='layer:Am1';}")
    stored = page.evaluate("()=>({mode:localStorage.getItem('mw.tlLayerMode'),focus:localStorage.getItem('mw.tlLayerFocus')})")
    assert stored == {'mode': 'focus', 'focus': 'Am1'}, stored
    assert page.locator('#tlGutter .lane-label[data-layer-key="Am1"] .layer-focus.on').count() == 1
    shot(page, 'ux-时间轴只看图层.png', '#timelineWrap')

    # 刷新后从 localStorage 恢复只看 Am1
    page.reload(wait_until='networkidle')
    page.wait_for_function("()=>window.MW?.S?.ready===true && !!MW.S.tl && !MW.S.ui.compileBusy", timeout=15000)
    page.evaluate("async()=>{if(MW.S.mode!=='pro')await MW.setMode('pro');}")
    page.evaluate(LAYER_PROJECT_JS)
    idle(page)
    page.evaluate("async()=>{await MW.setMode('pro');}")
    full_tracks(page)
    page.wait_for_selector('#tlLanes [data-lane="layer:Am1"]', timeout=9000)
    page.wait_for_function("()=>!document.querySelector('#tlLayerMode').hidden")
    assert page.locator('#tlLayerMode').input_value() == 'focus:Am1'
    layer_lanes = page.evaluate("[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].map(x=>x.dataset.lane).filter(x=>x.startsWith('layer:'))")
    assert layer_lanes == ['layer:Am1'], layer_lanes

    # 点左栏图层聚焦按钮退出只看 -> 全部；再点一次进入只看
    page.locator('#tlGutter .lane-label[data-layer-key="Am1"] .layer-focus').click()
    page.wait_for_function("()=>[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].some(x=>x.dataset.lane==='layer:AmS1')")
    assert page.evaluate("()=>localStorage.getItem('mw.tlLayerMode')") == 'all'
    assert page.evaluate("()=>localStorage.getItem('mw.tlLayerFocus')") is None
    lanes_all = page.evaluate("[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].map(x=>x.dataset.lane)")
    assert 'layer:AmS1' in lanes_all and 'layer:BbS1' in lanes_all and 'layer:Am10' in lanes_all, lanes_all
    page.locator('#tlGutter .lane-label[data-layer-key="Am1"]').click()
    page.wait_for_function("()=>{const l=[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].map(x=>x.dataset.lane).filter(x=>x.startsWith('layer:'));return l.length===1&&l[0]==='layer:Am1';}")
    assert page.evaluate("()=>localStorage.getItem('mw.tlLayerMode')") == 'focus'
    assert page.evaluate("()=>localStorage.getItem('mw.tlLayerFocus')") == 'Am1'
    # 收尾回全部
    page.locator('#tlLayerMode').select_option('all')
    page.wait_for_function("()=>[...document.querySelectorAll('#tlLanes .tl-lane[data-lane]')].some(x=>x.dataset.lane==='layer:AmS1')")
    print('PASS 时间轴图层轴 隐藏辅助层 / 只看单层 / 刷新持久化 / 左栏聚焦切换', flush=True)


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=pro&shot=ux'
    with tempfile.TemporaryDirectory(prefix='editor-ux-', dir=TMP) as projects:
        proc = subprocess.Popen(
            [str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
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
                page.wait_for_function("()=>window.MW?.S?.ready===true && !!MW.S.tl && !MW.S.ui.compileBusy", timeout=15000)
                page.evaluate("async()=>{if(MW.S.mode!=='pro')await MW.setMode('pro');}")
                page.evaluate("()=>{MW.Skin.use('echo',{save:false});MW.Skin.setTheme('light');}")
                canvas_fit_cover_and_restore(page)
                page.evaluate(LAYER_PROJECT_JS)
                idle(page)
                panels_layers_slots(page)
                timeline_layer_modes(page)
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
