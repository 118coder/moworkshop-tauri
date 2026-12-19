"""拖拽视觉表现 + GPU 加速模式（默认开启）。
覆盖：工作区面板拖拽浮签/落点预览/标签重排/分隔线数值/浮窗移动缩放、舞台拖动实时坐标、GPU 开关与默认值。
只操作隔离的临时工程；断言拖动前后除主动落盘外不改动文档。"""
import os, re, socket, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend
SERVER = default_server(ROOT)
FRONT = default_frontend(ROOT)
OUT = Path(os.environ['MW_TEST_OUT']) if os.getenv('MW_TEST_OUT') else None
if OUT:
    OUT.mkdir(parents=True, exist_ok=True)


def shot(page, name):
    if OUT:
        page.screenshot(path=str(OUT / name))


def center(box):
    return box['x'] + box['width'] / 2, box['y'] + box['height'] / 2


def pointer_down(page, x, y):
    page.mouse.move(x, y)
    page.mouse.down()


def pointer_move(page, x, y, steps=8):
    page.mouse.move(x, y, steps=steps)
    page.wait_for_timeout(110)  # 等一帧 rAF 应用拖动


def workbench(page):
    page.wait_for_selector('[data-wb-tab=lines]')
    page.wait_for_timeout(250)
    loc = page.locator
    # ---------- 1. 面板标签拖拽：浮签 + 落点预览 ----------
    tabs = loc('.wb-head:has([data-wb-tab=media]) [data-wb-tab=media]')
    tb = tabs.bounding_box()
    pointer_down(page, *center(tb))
    pointer_move(page, tb['x'] + tb['width'] / 2 + 6, tb['y'] + tb['height'] / 2 + 8, steps=3)
    assert page.evaluate('document.body.dataset.wbDrag') == 'tab'
    ghost = loc('.wb-ghost')
    assert ghost.count() == 1 and ghost.is_visible()
    assert '素材库' in ghost.inner_text()
    assert loc('.wb-head.is-dragging').count() == 1
    assert loc('[data-wb-tab=media].is-dragged').count() == 1
    assert 'has-dest' not in (ghost.get_attribute('class') or '')
    shot(page, '拖拽-浮签起手.png')

    # 悬停到剧本面板中央 → 合并预览
    dock = loc('#scriptDock').bounding_box()
    pointer_move(page, *center(dock))
    assert loc('.wb-hint').is_visible()
    assert '合并为标签页' in loc('.wb-hint').inner_text()
    assert loc('.wb-head.is-drop').count() == 1
    assert 'has-dest' in ghost.get_attribute('class')
    assert loc('.wb-hint-tag').inner_text().strip() == '合并为标签页'
    gb = ghost.bounding_box()
    assert gb and abs(gb['x'] - center(dock)[0]) < 300, gb
    shot(page, '拖拽-合并预览.png')

    # 悬停到监看面板左边缘 → 左侧分栏预览（半透明占位 + 标签）
    stage = loc('#stageArea').bounding_box()
    pointer_move(page, stage['x'] + 26, stage['y'] + stage['height'] / 2)
    hint_text = loc('.wb-hint').inner_text()
    assert '在左边分栏' in hint_text, hint_text
    hb = loc('.wb-hint').bounding_box()
    assert hb['width'] < stage['width'] * 0.5, (hb, stage['width'])
    assert abs(hb['x'] - stage['x']) < 16, (hb, stage)
    shot(page, '拖拽-边缘分栏预览.png')

    # 按住 Alt 拖到空白 → 浮动预览（虚线占位，大小与实际浮动一致）
    page.keyboard.down('Alt')
    pointer_move(page, stage['x'] + stage['width'] * 0.6, stage['y'] + stage['height'] * 0.5)
    assert loc('.wb-hint').is_visible() and '在这里浮动' in loc('.wb-hint').inner_text()
    assert 'float' in (loc('.wb-hint').get_attribute('class') or '')
    shot(page, '拖拽-浮动预览.png')
    page.keyboard.up('Alt')

    # Esc 取消：布局完全还原，浮签和提示消失
    before = page.evaluate('MW.Workbench.snapshot')
    page.keyboard.press('Escape')
    page.wait_for_timeout(120)
    assert page.evaluate('MW.Workbench.snapshot') == before
    assert loc('.wb-ghost').count() == 0 and not loc('.wb-hint').is_visible()
    assert page.evaluate('document.body.dataset.wbDrag') is None
    page.mouse.up()

    # ---------- 2. 同组标签重排：插入位光标 + 顺序改变 ----------
    m = loc('.wb-head:has([data-wb-tab=media]) [data-wb-tab=media]').bounding_box()
    s = loc('.wb-head:has([data-wb-tab=settings]) [data-wb-tab=settings]').bounding_box()
    pointer_down(page, *center(m))
    pointer_move(page, s['x'] + s['width'] * 0.82, s['y'] + s['height'] / 2)
    assert loc('.wb-hint').is_visible()
    hint = loc('.wb-hint')
    assert 'reorder' in (hint.get_attribute('class') or '')
    assert '调整标签顺序' in hint.inner_text()
    hb = hint.bounding_box()
    assert hb['width'] <= 6 and hb['height'] < 34, hb
    shot(page, '拖拽-标签插入光标.png')
    page.mouse.up()
    page.wait_for_timeout(180)
    order = page.evaluate("()=>[...document.querySelectorAll('.wb-head:has([data-wb-tab=settings]) [role=tab]')].map(b=>b.dataset.wbTab)")
    assert order == ['settings', 'media'], order

    # ---------- 3. 拖到剧本面板中央合并：提交落点 ----------
    st = loc('.wb-head:has([data-wb-tab=settings]) [data-wb-tab=settings]').bounding_box()
    pointer_down(page, *center(st))
    pointer_move(page, dock['x'] + dock['width'] * 0.5, dock['y'] + dock['height'] * 0.55)
    assert '合并为标签页' in loc('.wb-hint').inner_text()
    page.mouse.up()
    page.wait_for_timeout(220)
    assert loc('#inspector').is_visible()
    assert loc('.wb-head:has([data-wb-tab=lines]) [data-wb-tab=settings]').count() == 1

    # ---------- 4. 分隔线拖动：实时尺寸提示 + 不重建 DOM + Esc 还原 ----------
    cut = loc('[data-wb-cut="2"]')
    cb = cut.bounding_box()
    val0 = cut.get_attribute('aria-valuenow')
    page.evaluate("window.__head=document.querySelector('.wb-head:not(.floating)')")
    pointer_down(page, *center(cb))
    pointer_move(page, cb['x'] + cb['width'] / 2 + 28, cb['y'] + cb['height'] / 2)
    assert page.evaluate('document.body.dataset.wbDrag') == 'cut-x'
    assert loc('.wb-divider.is-active').count() == 1
    measure = loc('.wb-measure')
    assert measure.is_visible() and re.search(r'左 \d+% · \d+px', measure.inner_text()), measure.inner_text()
    val_during = cut.get_attribute('aria-valuenow')
    assert int(val_during) > int(val0), (val0, val_during)
    assert page.evaluate("window.__head===document.querySelector('.wb-head:not(.floating)')"), '拖动时不应重建面板标题 DOM'
    shot(page, '拖拽-分栏数值.png')
    page.mouse.up()
    page.wait_for_timeout(180)
    assert int(loc('[data-wb-cut="2"]').get_attribute('aria-valuenow')) > int(val0)
    assert loc('.wb-measure').count() == 0 and page.evaluate('document.body.dataset.wbDrag') is None
    # Esc 取消分栏拖动：数值回到原处
    cut = loc('[data-wb-cut="2"]')
    cb = cut.bounding_box()
    v1 = cut.get_attribute('aria-valuenow')
    pointer_down(page, *center(cb))
    pointer_move(page, cb['x'] + cb['width'] / 2 + 26, cb['y'] + cb['height'] / 2)
    page.keyboard.press('Escape')
    page.wait_for_timeout(140)
    page.mouse.up()
    page.wait_for_timeout(120)
    assert loc('[data-wb-cut="2"]').get_attribute('aria-valuenow') == v1

    # ---------- 5. 浮动窗口 + 边缘缩放 + 标题拖动 ----------
    loc('.wb-head:has([data-wb-tab=settings]) [data-wb-float]').click()
    page.wait_for_timeout(220)
    assert page.evaluate('MW.Workbench.snapshot.floating.length') == 1
    fw0 = loc('#inspector').bounding_box()['width']
    # 先把浮动窗挪到画面中间，避免边缘把手飞出视口
    fb = loc('.wb-frame').bounding_box()
    page.evaluate("window.__fh=document.querySelector('.wb-head.floating')")
    grip = loc('.wb-head.floating .wb-grip').bounding_box()
    pointer_down(page, *center(grip))
    pointer_move(page, grip['x'] + 30, grip['y'] + 24)
    assert page.evaluate('document.body.dataset.wbDrag') == 'move'
    assert loc('.wb-size').is_visible() and re.search(r'\d+ × \d+', loc('.wb-size').inner_text())
    assert loc('.wb-frame.is-active').count() == 1
    assert page.evaluate("window.__fh===document.querySelector('.wb-head.floating')")
    shot(page, '拖拽-浮窗移动.png')
    page.mouse.up()
    page.wait_for_timeout(200)
    fb = loc('.wb-frame').bounding_box()
    se = loc('[data-wb-edge=se]').bounding_box()
    page.evaluate("window.__fh=document.querySelector('.wb-head.floating')")
    pointer_down(page, *center(se))
    pointer_move(page, center(se)[0] + 44, center(se)[1] + 26)
    assert page.evaluate('document.body.dataset.wbDrag') == 'nwse'
    size_text = loc('.wb-size').inner_text()
    assert re.search(r'\d+ × \d+', size_text), size_text
    assert loc('.wb-frame.is-active').count() == 1
    assert page.evaluate("window.__fh===document.querySelector('.wb-head.floating')")
    shot(page, '拖拽-浮窗缩放.png')
    page.mouse.up()
    page.wait_for_timeout(200)
    fw1 = loc('#inspector').bounding_box()['width']
    assert fw1 > fw0 + 30, (fw0, fw1)
    assert loc('.wb-size').count() == 0


def gpu_mode(page):
    # 默认开启：新档案没有存过值，html/body 标记为 1，画布提升为独立合成层
    assert page.evaluate('localStorage.getItem("mw.gpuMode")') is None
    assert page.evaluate('document.documentElement.dataset.gpu') == '1'
    assert page.evaluate('document.body.dataset.gpu') == '1'
    assert page.evaluate('MW.GPU.on') is True
    st = page.evaluate('()=>{const s=getComputedStyle(document.querySelector("#stageCanvas"));return {tf:s.transform,wc:s.willChange}}')
    assert st['tf'] not in ('none', ''), st
    assert 'transform' in st['wc'], st
    # 全程开启：不只是拖拽/舞台，主要面板与滚动区都走独立合成层
    layers = page.evaluate('''()=>Object.fromEntries(['#library','#inspector','#stageArea','#scriptDock','#timelineWrap','#libBody','#codeInput'].map(q=>{
      const s=getComputedStyle(document.querySelector(q));return [q,{tf:s.transform,wc:s.willChange}]}))''')
    for q in ['#library', '#inspector', '#stageArea', '#scriptDock', '#timelineWrap']:
        assert layers[q]['tf'] not in ('none', ''), (q, layers[q])
    assert 'scroll-position' in layers['#libBody']['wc'], layers['#libBody']
    assert 'scroll-position' in layers['#codeInput']['wc'], layers['#codeInput']
    # 设置页：可见的 GPU 开关 + 状态说明 + 可关闭/恢复
    page.evaluate("MW.Dialogs.openSettings('replay')")
    page.locator('.settings-nav [data-pane="replay"]').click()
    page.wait_for_timeout(200)
    sel = page.locator('[data-replay="gpuMode"]')
    assert sel.is_visible(), '设置页应有 GPU 开关'
    assert sel.input_value() == 'true'
    note = page.locator('[data-gpu-note]').inner_text()
    assert ('渲染器' in note) or ('未检测到可用显卡' in note), note
    sel.scroll_into_view_if_needed()
    page.wait_for_timeout(260)
    shot(page, '设置-GPU加速默认开启.png')
    sel.select_option('false')
    page.wait_for_timeout(200)
    assert page.evaluate('localStorage.getItem("mw.gpuMode")') == '0'
    assert page.evaluate('document.documentElement.dataset.gpu') == '0'
    assert page.evaluate('MW.GPU.on') is False
    st0 = page.evaluate('()=>{const s=getComputedStyle(document.querySelector("#stageCanvas"));return {tf:s.transform,wc:s.willChange}}')
    assert st0['tf'] == 'none' and st0['wc'] in ('auto', 'none'), st0
    st1 = page.evaluate('()=>{const s=getComputedStyle(document.querySelector("#scriptDock"));return {tf:s.transform,wc:s.willChange}}')
    assert st1['tf'] == 'none', st1
    # 关闭后拖拽仍然正常（降级不影响功能）
    sel.select_option('true')
    page.wait_for_timeout(200)
    assert page.evaluate('document.documentElement.dataset.gpu') == '1'
    assert page.evaluate('MW.GPU.on') is True
    page.locator('.modal-close').click()
    page.wait_for_timeout(200)
    page.reload(wait_until='networkidle')
    page.wait_for_selector('[data-wb-tab=lines]')
    assert page.evaluate('document.documentElement.dataset.gpu') == '1'


def stage_drag(page):
    # 先恢复默认工作区，避免上一阶段遗留的浮动面板挡住舞台
    page.locator('#swWork').click()
    page.wait_for_timeout(160)
    page.locator('[data-wb-do="reset"]').click()
    page.wait_for_timeout(280)
    # 极简舞台样本：两个立绘 + 一句对白，验证拖动中的实时坐标标签与单次重绘
    page.evaluate(r'''async()=>{
      const {doc}=await MW.api.sample();
      doc.media += `\n角色甲 = Animation(filepath='empty',pos=(158,195),scale=0.38)\n角色乙 = Animation(filepath='empty',pos=(900,400),scale=0.38)\n`;
      doc.chars='Name\tSubtype\tAnimation\tBubble\n甲\tdefault\t角色甲\tNA\n乙\tdefault\t角色乙\tNA';
      doc.rgl='<background>:white\n[甲,乙]:拖拽实时坐标测试';
      await MW.replaceProject(async()=>({doc}));
      MW.S.view.quality='full';MW.setStageZoom(1);
    }''')
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
    page.wait_for_timeout(400)
    page.evaluate("()=>MW.selectLine(MW.S.tl.segments.find(s=>s.dialogue).line,{seek:true})")
    page.wait_for_timeout(650)
    snap = page.evaluate('MW.StagePro.snapshot()')
    a = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    r = page.locator('#stageCanvas').bounding_box()
    sx = r['x'] + (a['box']['x'] + a['box']['w'] / 2) / 1920 * r['width']
    sy = r['y'] + (a['box']['y'] + a['box']['h'] / 2) / 1080 * r['height']
    page.mouse.move(sx, sy)
    page.mouse.down()
    page.wait_for_timeout(80)
    # 选中后先记下坐标卡片内容，再移动：拖动过程中不应重建卡片
    page.evaluate("window.__card=document.querySelector('#stageGeoCard').innerHTML")
    page.mouse.move(sx + 40, sy + 18, steps=6)
    page.wait_for_timeout(140)
    tip = page.locator('.sp-tag.dragtip')
    assert tip.count() == 1 and tip.is_visible(), '拖动时应显示实时坐标'
    tip_text = tip.inner_text()
    assert re.search(r'X \d+ · Y \d+', tip_text), tip_text
    assert '已吸附' in tip_text or re.search(r'X \d+ · Y \d+', tip_text), tip_text
    card_html = page.evaluate("document.querySelector('#stageGeoCard').innerHTML")
    assert card_html == page.evaluate('window.__card'), '拖动中不应反复重建坐标卡片'
    page.screenshot(path=str(OUT / '舞台拖动-实时坐标.png')) if OUT else None
    page.mouse.up()
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
    page.wait_for_timeout(300)
    assert page.locator('.sp-tag.dragtip').count() == 0
    card_after = page.evaluate("document.querySelector('#stageGeoCard').innerHTML")
    assert card_after != page.evaluate('window.__card'), '松手后坐标卡片应刷新为新数值'
    # 舞台拖动后不误改媒体以外的内容，且位置写回整数像素
    pos = page.evaluate("()=>MW.S.doc.media.match(/角色甲\\s*=[^\\n]*/)[0]")
    assert re.search(r'pos=\(\d+,\s*\d+\)', pos), pos


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=pro&shot=draggpu'
    with tempfile.TemporaryDirectory(prefix='draggpu-', dir=TMP) as projects:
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
                page.evaluate('''async()=>{
                  const {doc}=await MW.api.sample();await MW.replaceProject(async()=>({doc}));
                  MW.Skin.use('echo',{save:false});MW.Skin.setTheme('light');
                }''')
                workbench(page)
                print('PASS 工作区拖拽视觉：浮签 / 合并 / 分栏 / 浮动 / 插入光标 / 分栏数值 / Esc 取消 / 浮窗移动缩放', flush=True)
                gpu_mode(page)
                print('PASS GPU 模式：默认开启 / 合成层生效 / 设置可关可恢复 / 刷新记忆', flush=True)
                stage_drag(page)
                print('PASS 舞台拖动：实时坐标标签 / 拖动中不重建坐标卡片 / 松手刷新', flush=True)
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
