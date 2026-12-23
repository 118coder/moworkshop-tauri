"""回声工坊工程缩放识别 + 普通模式选取框移动/等比例缩放回归。

验证：
1. 打开回声工坊 .rgpj 时媒体 scale/pos 原样识别（0.75 / (502,187)），属性面板与画布一致；
2. 重新打开同一 .rgpj 时刷新未改动的同名导入副本，不再让旧副本（scale=1）遮住新工程；
3. 绿色选取框四角手柄在缩小的画布上仍保持可点击尺寸（>=10px），四角拖动均等比缩放；
4. 拖动绿色选取框内部可移动图片，scale 不变。
"""
import base64
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend  # noqa: E402

SERVER = default_server(ROOT)
FRONT = default_frontend(ROOT)
OUT = Path(os.environ['MW_TEST_OUT']) if os.getenv('MW_TEST_OUT') else None
if OUT:
    OUT.mkdir(parents=True, exist_ok=True)


def shot(page, name):
    if OUT:
        try:
            page.locator('#enCanvas').screenshot(path=str(OUT / name))
        except Exception:
            page.screenshot(path=str(OUT / name))


def rgpj_bytes(scale):
    return json.dumps({
        'config': {'Name': '缩放工程', 'Width': 1920, 'Height': 1080, 'frame_rate': 30},
        'mediadef': {
            '诺艾尔_悲伤': {
                'type': 'Animation', 'filepath': 'assets/echo/heart.png',
                'scale': scale, 'pos': [502, 187],
            }
        },
        'chartab': {},
        'logfile': {'第一集': {'0': {'type': 'wait', 'time': 1.0}}},
    }, ensure_ascii=False).encode('utf-8')


def post(base, path, payload):
    req = urllib.request.Request(base + path, data=json.dumps(payload).encode('utf-8'),
                                 headers={'Content-Type': 'application/json', 'Origin': base})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def check_copy_refresh(base, tdir):
    if os.environ.get('MW_TEST_SKIP_COPY_REFRESH') == '1':
        return
    stale = rgpj_bytes(1.0)
    fresh = rgpj_bytes(0.75)
    for label, data in [('旧版', stale), ('新版', fresh)]:
        post(base, '/api/project/open-bytes',
             {'filename': '缩放工程.rgpj', 'data': base64.b64encode(data).decode(), 'inspectOnly': False})
        if label == '旧版':
            assert (Path(tdir) / '缩放工程.emprojects').is_file()
    assert not (Path(tdir) / '缩放工程-2.emprojects').exists(), '同名未改动导入副本应原地刷新，不应生成 -2'
    with urllib.request.urlopen(base + '/api/project/load?name=' + urllib.parse.quote('缩放工程'), timeout=30) as r:
        loaded = json.load(r)
    assert 'scale=0.75' in loaded['doc']['media'] and 'pos=(502,187)' in loaded['doc']['media'], loaded['doc']['media']
    print('PASS 重新打开回声工程：同名导入副本原地刷新，保留 scale=0.75', flush=True)


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=pro&shot=echoscale'
    with tempfile.TemporaryDirectory(prefix='echoscale-', dir=TMP) as tdir:
        rgpj = Path(tdir) / '缩放工程.rgpj'
        rgpj.write_bytes(rgpj_bytes(0.75))
        proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', tdir],
                                cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(120):
                try:
                    urlopen = urllib.request.urlopen(url, timeout=1)
                    urlopen.close()
                    break
                except OSError:
                    time.sleep(.1)
            base = f'http://127.0.0.1:{port}'
            check_copy_refresh(base, tdir)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(9000)
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate('''async(p)=>{
                  await MW.replaceProject(()=>MW.api.rgpjOpen(p, null),{source:true});
                  await MW.setMode('normal'); await MWEcho.reload();
                  MWEcho.open({id:'media-Animation',kind:'media',type:'Animation'});
                }''', rgpj.as_posix())
                page.wait_for_selector('#cvInner .cv-obj img')
                page.wait_for_function('''()=>{const i=document.querySelector('#cvInner .cv-obj img');return i&&i.complete&&i.naturalWidth>0;}''', timeout=9000)
                page.locator('.en-card').filter(has=page.locator('.en-card-title', has_text='诺艾尔_悲伤')).first.click()
                page.wait_for_timeout(300)
                info = page.evaluate('''()=>{
                  const rows=[...document.querySelectorAll('#enProps .en-row')].map(r=>r.textContent.trim());
                  return {args:MWEcho.state.sel?.args,scaleRow:rows.find(r=>r.includes('缩放')),posRow:rows.find(r=>r.includes('位置')),
                    dots:MWEcho.debug.ipwDots().filter(d=>d.mode==='posScale')};
                }''')
                assert info['args']['scale'] == 0.75 and info['args']['pos'] == [502, 187], info
                assert '0.75' in info['scaleRow'] and '(502,187)' in info['posRow'], info
                assert len(info['dots']) == 1 and info['dots'][0]['size'] == [188, 171], info
                shot(page, '回声工程缩放0.75.png')
                print('PASS 打开回声工坊工程：缩放 0.75 / 位置 (502,187) 原样识别', flush=True)

                # 画布缩小后手柄仍保持可点击尺寸
                size = page.locator('.ipw-dot.green.p2').first.bounding_box()
                assert size['width'] >= 10 and size['height'] >= 10, size

                def media_line():
                    return page.evaluate('()=>MW.S.doc.media.split("\\n").find(l=>l.startsWith("诺艾尔_悲伤"))')

                for which, dx, dy in [('p2', 40, 40), ('p1', -30, -30), ('p3', 30, -30), ('p4', -30, 30)]:
                    before = page.evaluate('()=>MWEcho.state.sel?.args.scale')
                    b = page.locator(f'.ipw-dot.green.{which}').first.bounding_box()
                    page.mouse.move(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
                    page.mouse.down()
                    page.mouse.move(b['x'] + b['width'] / 2 + dx, b['y'] + b['height'] / 2 + dy, steps=8)
                    page.mouse.up()
                    page.wait_for_timeout(250)
                    after = page.evaluate('()=>MWEcho.state.sel?.args.scale')
                    assert after > before, (which, before, after, media_line())
                shot(page, '选取框四角等比缩放.png')
                print('PASS 选取框四角手柄：固定屏幕尺寸，拖动四角均等比放大', flush=True)

                # 拖动选取框内部移动图片，缩放保持不变
                scale_before = page.evaluate('()=>MWEcho.state.sel?.args.scale')
                pos_before = page.evaluate('()=>MWEcho.state.sel?.args.pos')
                b = page.locator('.ipw-box.green').first.bounding_box()
                page.mouse.move(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
                page.mouse.down()
                page.mouse.move(b['x'] + b['width'] / 2 + 30, b['y'] + b['height'] / 2 + 20, steps=8)
                page.mouse.up()
                page.wait_for_timeout(250)
                pos_after = page.evaluate('()=>MWEcho.state.sel?.args.pos')
                scale_after = page.evaluate('()=>MWEcho.state.sel?.args.scale')
                assert pos_after[0] > pos_before[0] and pos_after[1] > pos_before[1], (pos_before, pos_after)
                assert scale_after == scale_before, (scale_before, scale_after)
                print('PASS 选取框内部拖动：移动图片，缩放保持不变', flush=True)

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
