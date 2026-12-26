"""第四十六轮回归：Tab 指令提示框固定尺寸、互动模式 natural 立绘归一化与手动微调、
互动退场全局预设（<设置:默认互动退场>）与单次覆盖回退。使用独立临时工程，不触碰用户工程。"""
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

MEDIA = "\n".join([
    "bai = Animation(filepath='char:bai',pos=(160,1080),scale=0.3)",
    "hei = Animation(filepath='char:hei',pos=(1140,1080),scale=0.3)",
])
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n甲\tdefault\tliu\tNA\tNA\t0\t0\n乙\tdefault\tcui\tNA\tNA\t0\t0"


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


def idle(page, ms=220):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=12000)
    page.wait_for_timeout(ms)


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


def click_popup(page, text):
    ok = page.evaluate("""(t)=>{
      const b=[...document.querySelectorAll('#rglPopup button')].find(x=>x.textContent.trim()===t);
      if(!b)return false; b.click(); return true;
    }""", text)
    assert ok, f'补全菜单没有「{text}」'
    idle(page, 160)


def popup_labels(page):
    return page.evaluate("()=>[...document.querySelectorAll('#rglPopup button')].map(b=>b.textContent.trim())")


def last_line(page):
    return page.evaluate("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")


def test_tab_popup_fixed(page):
    fresh(page, rgl='[旁白]:占位')
    page.evaluate("async()=>{await MW.CommandZh.setLanguage('zh-CN',{emit:false});await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput:not([readonly])')
    page.locator('#rglInput').click()
    page.keyboard.press('Control+End')
    page.keyboard.press('Enter')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')

    def metrics():
        return page.evaluate("""()=>{
          const p=document.querySelector('#rglPopup');
          const r=p.getBoundingClientRect();
          const d=document.querySelector('#rglPopupDoc');
          const dr=d?d.getBoundingClientRect():null;
          return {w:+r.width.toFixed(2),h:+r.height.toFixed(2),x:+r.x.toFixed(2),y:+r.y.toFixed(2),
            dh:dr?+dr.height.toFixed(2):0,desc:(d?.textContent||'').trim()};
        }""")

    first = metrics()
    assert abs(first['w'] - 360) < 1.5 and abs(first['h'] - 360) < 1.5, ('Tab 补全弹窗尺寸应固定为 360×360', first)
    assert abs(first['dh'] - 104) < 1.5, ('说明区应固定 104px 高', first)
    docs = set()
    for _ in range(14):
        m = metrics()
        assert abs(m['w'] - first['w']) < 0.1 and abs(m['h'] - first['h']) < 0.1, ('切换指令时弹窗尺寸抖动', first, m)
        assert abs(m['dh'] - first['dh']) < 0.1, ('切换指令时说明区高度抖动', first, m)
        docs.add(m['desc'][:28])
        page.keyboard.press('ArrowDown')
        page.wait_for_timeout(60)
    assert len(docs) >= 3, ('应切换过多种不同说明文本', docs)

    # 设置指令补全一路 Tab：<设置:默认互动退场>:
    page.keyboard.press('Escape')
    page.wait_for_function("()=>document.querySelector('#rglPopup').hidden")
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    click_popup(page, '设置')
    assert last_line(page) == '<设置:>:', last_line(page)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    assert '默认互动退场' in popup_labels(page), popup_labels(page)
    click_popup(page, '默认互动退场')
    assert last_line(page) == '<设置:默认互动退场>:', last_line(page)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    opts = popup_labels(page)
    for want in ('滑出淡出（默认）', '原地淡出', '滑出', '直接替换', '跟随全局预设'):
        assert want in opts, (want, opts)
    click_popup(page, '原地淡出')
    assert last_line(page) == '<设置:默认互动退场>:<淡出=>', last_line(page)
    canonical = page.evaluate("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))")
    assert canonical == '<set:interactive_exit_method_default>:<fade=>', canonical
    assert page.evaluate("()=>MW.CommandZh.show('<set:interactive_exit_method_default>:<slidefade=15>')") == '<设置:默认互动退场>:<滑出淡出=15>'
    assert page.evaluate("()=>MW.CommandZh.read('<设置:默认互动退场>:<滑出淡出=15>')") == '<set:interactive_exit_method_default>:<slidefade=15>'
    assert page.evaluate("()=>{const d=MW.CommandDocs?.COMMAND_DOCS?.interactive_exit_method_default;return !!(d&&d.desc)}")
    print('PASS Tab 指令提示框固定尺寸 + 默认互动退场补全/中英映射', flush=True)


def wait_images(page):
    page.wait_for_function("""()=>{const g=k=>{const r=MW.Stage.compositeTools.getImage(k);return !!(r&&r.ready&&r.img&&r.img.naturalWidth)};return g('bai')&&g('hei');}""", timeout=15000)


def scene_sprite_info(page):
    return page.evaluate("""()=>{
      const line=MW.lines().length;
      const seg=MW.segmentOfLine(line);
      const pn=MW.Features.Stage.PortraitNorm;
      return {line,start:seg.start,sps:(seg.scene.sprites||[]).map(sp=>{
        const img=MW.Stage.compositeTools.getImage(sp.portrait)?.img;
        const box=MW.FrameLayout.box(sp);
        return {name:sp.name,fit:sp.fit,anchor:sp.anchor,x:sp.x,y:sp.y,scale:sp.scale,portrait:sp.portrait,
          role:sp.interactive?.role,weaken:sp.interactive?.weaken,exitDur:sp.interactive?.exitDur||0,
          exitDx:sp.interactive?.exitDx||0,exitStart:sp.interactive?.exitStart||0,enterDur:sp.interactive?.enterDur||0,
          box,manual:pn.manual(sp)};
      })};
    }""")


def test_interactive_normalization_and_manual(page):
    rgl = '<interactive:turn>:on\n[甲]:第一句\n[乙]:第二句'
    page.evaluate("async()=>{await MW.setMode('pro');}")
    fresh(page, rgl=rgl, media=MEDIA, chars=CHARS)
    wait_images(page)
    info = scene_sprite_info(page)
    sps = {s['name']: s for s in info['sps']}
    assert set(sps) == {'甲', '乙'}, sps
    assert sps['甲']['x'] == 460 and sps['乙']['x'] == 1460, sps
    for name, want_x in (('甲', 460), ('乙', 1460)):
        s = sps[name]
        assert s['fit'] == 'natural' and s['anchor'] == 'interactive-bottom' and s['y'] == 1080, s
        b = s['box']
        assert abs((b['x'] + b['w'] / 2) - want_x) < 0.05, ('可见内容中心应落在座位中心', s)
        assert abs((b['y'] + b['h']) - 1080) < 0.05, ('可见内容底部应落在座位基线', s)
        assert abs(b['h'] - 1000 * s['scale']) < 0.05, ('可见身高应归一化到 1000×scale', s)
        assert b['x'] >= 0 and b['x'] + b['w'] <= 1920, ('归一化后不应越界', s)

    # 媒体属性面板加手动微调字段并写回媒体定义
    page.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({id:'media-Animation',kind:'media',type:'Animation'});}")
    page.wait_for_selector('#echoNormal .en-card')
    page.locator('#echoNormal .en-card').filter(has_text='bai').first.click()
    page.wait_for_selector('#enProps [data-val-act="num:interactive_dx"]')
    heads = page.evaluate("()=>[...document.querySelectorAll('#enProps .en-group-head')].map(x=>x.textContent.trim())")
    assert '互动定位微调' in heads, heads
    labels = page.evaluate("()=>[...document.querySelectorAll('#enProps .en-row > label')].map(x=>x.textContent.trim())")
    for want in ('水平偏移 X', '垂直偏移 Y', '缩放倍率'):
        assert want in labels, (want, labels)
    scale_text = page.locator('#enProps [data-val-act="num:interactive_scale"]').text_content().strip()
    assert scale_text == '1', ('默认缩放应显示 1', scale_text)

    def set_num(key, val):
        page.locator(f'#enProps [data-val-act="num:{key}"]').click()
        inp = page.locator('#enProps .val-inline-input')
        inp.fill(str(val))
        inp.press('Enter')
        page.wait_for_function("([k,v])=>{const m=MW.MediaCodec.parseMediaText(MW.S.doc.media).find(x=>x.name==='bai');return m&&m.args[k]===v;}", arg=[key, val])

    set_num('interactive_dx', 120)
    set_num('interactive_dy', -40)
    set_num('interactive_scale', 0.5)
    assert page.evaluate("()=>/interactive_dx\\s*=\\s*120/.test(MW.S.doc.media)&&/interactive_dy\\s*=\\s*-40/.test(MW.S.doc.media)&&/interactive_scale\\s*=\\s*0.5/.test(MW.S.doc.media)")

    idle(page)
    page.evaluate("async()=>{await MW.setMode('pro');}")
    idle(page)
    wait_images(page)
    info2 = scene_sprite_info(page)
    a = {s['name']: s for s in info2['sps']}['甲']
    assert a['manual'] == {'dx': 120, 'dy': -40, 'scale': 0.5}, a['manual']
    assert a['x'] == 460 and a['y'] == 1080, ('手动微调不写回座位坐标', a)
    b = a['box']
    assert abs((b['x'] + b['w'] / 2) - 580) < 0.05, ('X 偏移应生效', a)
    assert abs((b['y'] + b['h']) - 1040) < 0.05, ('Y 偏移应生效', a)
    assert abs(b['h'] - 150) < 0.05, ('缩放倍率应生效', a)
    print('PASS 互动模式 natural 立绘自动归一化 + 手动 X/Y/缩放持久化', flush=True)


def exit_case(page, lines):
    fresh(page, rgl='\n'.join(lines), media=MEDIA, chars=CHARS)
    return scene_sprite_info(page)


def test_interactive_exit_preset(page):
    # 1) 全局预设：<设置:默认互动退场>:<fade=12> -> 退场只淡出不滑动，时长 12。
    info = exit_case(page, [
        '<set:interactive_exit_method_default>:<fade=12>',
        '<interactive:turn>:weaken=exit,in_dur=0',
        '[甲]:第一句',
        '[乙]:第二句',
    ])
    ex = {s['name']: s for s in info['sps']}.get('甲')
    assert ex and ex['role'] == 'exiting', info
    assert ex['weaken'] == 'exit:fade' and ex['exitDur'] == 12 and ex['exitDx'] == 0, ex
    iv = page.evaluate("""({start,dur})=>{const seg=MW.segmentOfLine(MW.lines().length);const sp=seg.scene.sprites.find(s=>s.name==='甲');const v=MW.FrameLayout.ivState(sp,start+Math.floor(dur/2));return {dx:v.dx,alpha:v.alphaMul};}""", {'start': ex['exitStart'], 'dur': ex['exitDur']})
    assert abs(iv['dx']) < 0.01 and 0 < iv['alpha'] < 1, ('fade 应只淡出不位移', iv)

    # 2) 单次覆盖：<interactive:turn>:exit=slide -> 只滑出，不淡出，默认时长 15、距离 64。
    info = exit_case(page, [
        '<set:interactive_exit_method_default>:<fade=12>',
        '<interactive:turn>:weaken=exit,in_dur=0,exit=slide',
        '[甲]:第一句',
        '[乙]:第二句',
    ])
    ex = {s['name']: s for s in info['sps']}.get('甲')
    assert ex and ex['weaken'] == 'exit:slide' and ex['exitDur'] == 15 and abs(ex['exitDx'] + 64) < 0.01, ex
    iv = page.evaluate("""({start,dur})=>{const seg=MW.segmentOfLine(MW.lines().length);const sp=seg.scene.sprites.find(s=>s.name==='甲');const v=MW.FrameLayout.ivState(sp,start+Math.floor(dur/2));return {dx:v.dx,alpha:v.alphaMul};}""", {'start': ex['exitStart'], 'dur': ex['exitDur']})
    assert -40 < iv['dx'] < -20 and abs(iv['alpha'] - 1) < 0.01, ('slide 应只滑出', iv)

    # 3) 清掉覆盖后自动回退到全局预设 fade=12。
    info = exit_case(page, [
        '<set:interactive_exit_method_default>:<fade=12>',
        '<interactive:turn>:weaken=exit,in_dur=0,exit=slide',
        '<interactive:turn>:exit=default',
        '[甲]:第一句',
        '[乙]:第二句',
    ])
    ex = {s['name']: s for s in info['sps']}.get('甲')
    assert ex and ex['weaken'] == 'exit:fade' and ex['exitDur'] == 12 and ex['exitDx'] == 0, ('未单独指定时应回退全局预设', ex)

    # 4) 未配置全局预设时保持旧行为：默认 slide+fade（15 帧、滑动 64）。
    info = exit_case(page, [
        '<interactive:turn>:weaken=exit,in_dur=0',
        '[甲]:第一句',
        '[乙]:第二句',
    ])
    ex = {s['name']: s for s in info['sps']}.get('甲')
    assert ex and ex['weaken'] == 'exit:slidefade' and ex['exitDur'] == 15 and abs(ex['exitDx'] + 64) < 0.01, ex

    # 5) 直接替换：退场当帧消失，不产生 exiting 精灵。
    info = exit_case(page, [
        '<set:interactive_exit_method_default>:<replace>',
        '<interactive:turn>:weaken=exit,in_dur=0',
        '[甲]:第一句',
        '[乙]:第二句',
    ])
    names = {s['name']: s for s in info['sps']}
    assert '甲' not in names and names.get('乙', {}).get('role') == 'active', ('replace 应立即消失', names)
    print('PASS 互动退场全局预设：fade/slide/slidefade/replace + 覆盖与回退', flush=True)


def run():
    TMP = ROOT / '.build-tmp'
    TMP.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round46-', dir=TMP) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1600, 'height': 1000})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(14000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_function('()=>!!(window.MW?.S.ready && MW.S.doc && MW.S.tl?.segments?.length)')
                if page.locator('#modalRoot.open').count():
                    page.locator('#modalRoot button').last.click()
                test_tab_popup_fixed(page)
                test_interactive_normalization_and_manual(page)
                test_interactive_exit_preset(page)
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
        print(f'FAIL round46_ui_interactive: {exc}', flush=True)
        raise
