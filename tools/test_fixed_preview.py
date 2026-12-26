"""普通模式固定预览回归（对齐回声工坊 MDFPreviewCanvas.fixed_media / set_fix）。

验证：
1. 固定预览把图片钉在画布底层；切换到其他图片后，固定图片仍保留，新图片显示在其上层；
2. 右键菜单同时提供「固定预览」与「解除固定预览」，解除后固定层清空；
3. Ctrl+E / Ctrl+Q 与画布右键菜单行为一致；
4. 固定层不参与拖拽/交互点，音频类拒绝固定。
"""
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


def canvas_state(page):
    return page.evaluate('''()=>{
      const inner=document.querySelector('#cvInner');
      const nodes=inner?[...inner.querySelectorAll('.cv-obj')]:[];
      const img=n=>n.querySelector('img')?.getAttribute('src')||'';
      const hit=(()=>{
        const active=nodes.find(n=>!n.classList.contains('cv-fixed'));
        const fixed=nodes.find(n=>n.classList.contains('cv-fixed'));
        if(!active||!fixed)return null;
        const a=active.getBoundingClientRect(),b=fixed.getBoundingClientRect();
        const x0=Math.max(a.left,b.left),x1=Math.min(a.right,b.right),y0=Math.max(a.top,b.top),y1=Math.min(a.bottom,b.bottom);
        if(x1<=x0+4||y1<=y0+4)return {empty:true,a:a.toJSON(),b:b.toJSON()};
        const stack=document.elementsFromPoint((x0+x1)/2,(y0+y1)/2);
        for(const el of stack){
          const o=el.closest&&el.closest('.cv-obj');
          if(o)return {fixed:o.classList.contains('cv-fixed'),src:img(o),stack:stack.map(e=>e.className||e.tagName)};
        }
        return {empty:true,stack:stack.map(e=>e.className||e.tagName),a:a.toJSON(),b:b.toJSON()};
      })();
      return {
        order:nodes.map(n=>n.classList.contains('cv-fixed')?'fixed:'+(n.dataset.fixedPreview||''):'active'),
        fixed: nodes.filter(n=>n.classList.contains('cv-fixed')).map(n=>({name:n.dataset.fixedPreview,src:img(n)})),
        active: nodes.filter(n=>!n.classList.contains('cv-fixed')).map(n=>img(n)),
        hit,
        hint:document.querySelector('#enCanvas .cv-hint')?.textContent||''
      };
    }''')


def select_card(page, name):
    card = page.locator('.en-card').filter(has=page.locator('.en-card-title', has_text=name)).first
    card.click()
    page.wait_for_timeout(120)
    return card


def ctx_items(page):
    return page.evaluate('''()=>[...document.querySelectorAll('#ctxRoot .ctx-item')].map(b=>({
      text:b.textContent.trim(), act:b.dataset.act||'', disabled:b.disabled}))''')


def click_ctx(page, act):
    page.locator(f'#ctxRoot .ctx-item[data-act="{act}"]').click()
    page.wait_for_timeout(150)


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=pro&shot=fixedpreview'
    with tempfile.TemporaryDirectory(prefix='fixedpreview-', dir=TMP) as projects:
        # 使用前端内置演示立绘（三张不同图片），避免测试写入用户工程或依赖外部素材
        red = 'assets/portraits/bai-normal.png'
        blue = 'assets/portraits/hei-normal.png'
        green = 'assets/portraits/hei-happy.png'
        media = (
            f"固定红 = Background(filepath='{red}',pos=(100,100),scale=0.1)\n"
            f"切换蓝 = Background(filepath='{blue}',pos=(100,100),scale=0.1)\n"
            f"切换绿 = Background(filepath='{green}',pos=(100,100),scale=0.1)\n"
            "测试音效 = Audio(filepath='sfx:door',volume=1)\n"
        )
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
                page.evaluate('''async(media)=>{
                  await MW.replaceProject(()=>MW.api.sample());
                  MW.S.doc.media=media;
                  MW.Skin.use('echo',{save:false});MW.Skin.setTheme('light');
                  await MW.compileNow();
                  await MW.setMode('normal');await MWEcho.reload();
                  MWEcho.open({id:'media-Background',kind:'media',type:'Background'});
                }''', media)
                page.wait_for_selector('#cvInner .cv-obj', state='attached')
                page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
                page.wait_for_function('''()=>{
                  const imgs=[...document.querySelectorAll('#cvInner .cv-obj img')];
                  return imgs.length>0 && imgs.every(i=>i.complete && i.naturalWidth>0);
                }''', timeout=8000)

                # 1. 初始无固定层；右键同时有「固定预览」与「解除固定预览」
                select_card(page, '固定红')
                st = canvas_state(page)
                assert not st['fixed'] and len(st['active']) == 1 and 'bai-normal.png' in st['active'][0], st
                card = select_card(page, '固定红')
                card.click(button='right')
                page.wait_for_selector('#ctxRoot .ctx-item')
                items = ctx_items(page)
                assert any(i['act'] == 'fixPreview' and i['text'].startswith('固定预览') for i in items), items
                assert any(i['act'] == 'unfixPreview' and i['text'].startswith('解除固定预览') for i in items), items
                click_ctx(page, 'fixPreview')
                st = canvas_state(page)
                assert len(st['fixed']) == 1 and st['fixed'][0]['name'] == '固定红', st
                assert '已固定预览' in st['hint'], st
                shot(page, '固定预览-已固定.png')

                # 2. 切换到另一张图片：固定图片保留在底层，新图片叠在其上层
                select_card(page, '切换蓝')
                st = canvas_state(page)
                assert st['order'] == ['fixed:固定红', 'active'], st
                assert len(st['fixed']) == 1 and 'bai-normal.png' in st['fixed'][0]['src'], st
                assert len(st['active']) == 1 and 'hei-normal.png' in st['active'][0], st
                assert st['hit'] and not st['hit'].get('fixed') and 'hei-normal.png' in st['hit'].get('src', ''), st
                shot(page, '固定预览-切换图片后新图在上.png')
                print('PASS 固定预览：固定层保留在底层，切换图片显示在上层', flush=True)

                # 3. 选中其他图片时右键仍可解除固定预览
                card = select_card(page, '切换蓝')
                card.click(button='right')
                page.wait_for_selector('#ctxRoot .ctx-item')
                items = ctx_items(page)
                assert any(i['act'] == 'unfixPreview' and i['text'].startswith('解除固定预览') for i in items), items
                click_ctx(page, 'unfixPreview')
                st = canvas_state(page)
                assert not st['fixed'] and len(st['active']) == 1 and 'hei-normal.png' in st['active'][0], st
                print('PASS 右键解除固定预览：切到别的图片后仍可解除，固定层清空', flush=True)

                # 4. Ctrl+E 固定 + Ctrl+Q 解除 + 画布右键菜单双向入口
                select_card(page, '固定红')
                page.keyboard.press('Control+e')
                page.wait_for_timeout(150)
                assert len(canvas_state(page)['fixed']) == 1, canvas_state(page)
                select_card(page, '切换绿')
                st = canvas_state(page)
                assert st['order'] == ['fixed:固定红', 'active'], st
                assert st['hit'] and not st['hit'].get('fixed') and 'hei-happy.png' in st['hit'].get('src', ''), st
                page.locator('#enCanvas').click(button='right', position={'x': 20, 'y': 20})
                page.wait_for_selector('#ctxRoot .ctx-item')
                items = ctx_items(page)
                assert any(i['act'] == 'fixPreview' for i in items) and any(i['act'] == 'unfixPreview' for i in items), items
                click_ctx(page, 'unfixPreview')
                assert not canvas_state(page)['fixed']
                select_card(page, '固定红')
                page.keyboard.press('Control+e')
                page.wait_for_timeout(150)
                assert len(canvas_state(page)['fixed']) == 1
                page.keyboard.press('Control+q')
                page.wait_for_timeout(150)
                assert not canvas_state(page)['fixed']
                print('PASS Ctrl+E / Ctrl+Q 与画布右键菜单固定/解除一致', flush=True)

                # 5. 音频类拒绝固定
                page.evaluate("()=>MWEcho.open({id:'media-Audio',kind:'media',type:'Audio'})")
                page.wait_for_timeout(180)
                card = select_card(page, '测试音效')
                card.click(button='right')
                page.wait_for_selector('#ctxRoot .ctx-item')
                click_ctx(page, 'fixPreview')
                assert not canvas_state(page)['fixed']
                print('PASS 音频类不进入固定预览层', flush=True)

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
