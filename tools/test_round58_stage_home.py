# -*- coding: utf-8 -*-
"""第五十八轮回归：演出台首页/系统模板/我的模板/AE 关键帧交互。

覆盖：
1. 首次进入演出台默认落在容器首页（rack），退出再进仍回容器首页；
2. 系统自带的「内置演出模板」迁入系统容器区，点左侧「系统容器」无实例时也能看到模板；
3. 顶部「效果预设」更名「演出编辑」；「我的模板」是独立模板管理页（预览/套用/导入导出），不直接打开时间轴；
4. 属性行秒表开启后支持移动播放头改值自动追加关键帧（AE 式多点动画），再点关闭恢复静态。
"""
import os
import socket
import subprocess
import sys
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


def idle(page, ms=180):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=12000)
    page.wait_for_timeout(ms)


def fresh(page):
    page.evaluate("""async ()=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      MW.S.doc.overrides.lines={};
      await MW.compileNow();
    }""")
    idle(page)


def enter_stage(page):
    page.set_viewport_size({'width': 1500, 'height': 940})
    page.evaluate("async()=>{await MW.setMode('stage');await MW.Composer.enter();}")
    page.wait_for_function("()=>MW.Composer.active && MW.Composer.doc")
    page.wait_for_timeout(260)


def ensure_role(page):
    role = page.evaluate("""()=>{
      const l=MW.Composer.doc.layers.find(x=>x.type==='角色'||x.type==='常驻立绘');
      return l?{id:l.id,off:!!l.off}:null;
    }""")
    if not role:
        page.locator('#cmRack .cr-side [data-cm="rackAdd:角色"]').click()
        page.wait_for_timeout(180)
        role = page.evaluate("()=>{const l=MW.Composer.doc.layers.find(x=>x.type==='角色');return {id:l.id,off:!!l.off};}")
    if role['off']:
        cb = page.locator(f'#cmRack .cr-flag input[data-use="{role["id"]}"]')
        if cb.count():
            cb.check()
        else:
            page.evaluate("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);if(l)l.off=false;}", role['id'])
        page.wait_for_timeout(180)
    return role['id']


def test_first_open_home_and_system_templates(page):
    fresh(page)
    enter_stage(page)
    # 首次进入演出台 = 启动台首页（hub），非时间轴
    assert page.evaluate("()=>document.body.dataset.cmPage") == 'hub'
    page.wait_for_selector('#cmRack [data-cm="page:rack"]')
    assert page.evaluate("()=>!document.querySelector('#cmTracks')?.getClientRects().length")
    # 退出再进仍回启动台首页
    page.evaluate("()=>MW.Composer.exit()")
    page.wait_for_function("()=>!MW.Composer.active")
    page.evaluate("async()=>{await MW.setMode('stage');await MW.Composer.enter();}")
    page.wait_for_function("()=>MW.Composer.active && document.body.dataset.cmPage==='hub'")
    # 显式进入「编辑容器」（rack）验证系统模板仅在系统分类展示
    page.locator('#cmHead [data-cm="page:rack"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='rack'")
    page.wait_for_selector('#cmRack #crGrid .cr-cards[data-cards="entity"]')
    assert page.locator('#cmRack #crGrid').is_visible()
    assert page.evaluate("()=>!document.querySelector('#cmTracks')?.getClientRects().length")

    # 「全部容器」首页不再显示内置演出模板 / 系统交互模板（只保留实体容器 + 系统容器实例）
    assert page.locator('#cmRack .cr-sec-entity .cr-template-card').count() == 0
    assert page.locator('#cmRack .cr-sec-sys .cr-template-card').count() == 0
    assert page.locator('#cmRack .cr-sec-tpl .cr-sys-template').count() == 0
    assert '系统内置演出模板' not in page.locator('#crGrid').inner_text()

    # 左侧「系统容器」分类：即使 0 个系统容器实例，才展示系统内置模板 + 系统交互模板
    page.locator('#cmRack [data-cm="rackGroup:系统"]').click()
    page.wait_for_timeout(220)
    assert page.locator('#cmRack .cr-sec-sys .cr-template-card').count() >= 8
    assert page.locator('#cmRack .cr-sec-sys .cr-template-card').first.is_visible()
    assert '系统内置演出模板' in page.locator('#cmRack .cr-sec-sys').inner_text()
    assert page.locator('#cmRack .cr-sec-tpl .cr-sys-template').count() >= 8
    assert '没有符合条件的容器' not in page.locator('#crGrid').inner_text()
    # 切回全部：模板区块再次隐藏
    page.locator('#cmRack [data-cm="rackGroup:全部"]').click()
    page.wait_for_timeout(160)
    assert page.locator('#cmRack .cr-sec-sys .cr-template-card').count() == 0
    assert page.locator('#cmRack .cr-sec-tpl .cr-sys-template').count() == 0
    print('PASS 首次进入=容器首页 + 系统模板仅在「系统容器」分类显示', flush=True)


def test_tabs_and_my_templates_page(page):
    fresh(page)
    enter_stage(page)
    page.wait_for_selector('#cmHead .cm-mode button')
    labels = page.locator('#cmHead .cm-mode button').all_text_contents()
    assert labels == ['演出台首页', '编辑容器', '模板总览', '演出编辑'], labels

    # 效果预设 → 演出编辑
    page.locator('#cmHead [data-cm="tab:效果预设"]').click()
    page.wait_for_selector('#cmEffects')
    assert page.evaluate("()=>document.body.dataset.cmPage") == 'edit'
    assert '效果和预设' in page.locator('#cmLibrary .cm-tabs').inner_text()

    # 保存一份自存模板，再进入「模板总览 → 我的模板」：独立管理页，不打开时间轴
    page.evaluate("async()=>{await MW.Composer.run('save');}")
    page.wait_for_timeout(500)
    page.locator('#cmHead [data-cm="page:templates"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='templates'")
    page.wait_for_selector('#cmRack .cm-tpl-page')
    page.locator('#cmRack [data-cm="tplTab:mine"]').click()
    page.wait_for_timeout(200)
    assert page.evaluate("()=>!document.querySelector('#cmTracks')?.getClientRects().length")
    assert not page.locator('#cmLibrary').is_visible()
    assert page.locator('#cmRack .cm-tpl-page [data-cm="import"]').count() == 1
    cards = page.locator('#cmRack .cm-tpl-card')
    assert cards.count() >= 1, cards.count()
    assert '内置演出模板' not in page.locator('#cmRack .cm-tpl-page').inner_text()
    first = cards.first
    assert first.locator('[data-cm^="open:"]').count() >= 1
    assert first.locator('[data-cm^="reuse:"]').count() == 1
    assert first.locator('[data-cm^="cast:"]').count() == 1
    assert first.locator('[data-cm^="delete:"]').count() == 1
    # 点卡片先开预览/替换弹窗，不直接进时间轴
    first.locator('.cm-tpl-card-main').click()
    page.wait_for_selector('#cmTemplateModal [data-tp="apply"]')
    assert page.evaluate("()=>document.body.dataset.cmPage") == 'templates'
    assert page.evaluate("()=>!document.querySelector('#cmTracks')?.getClientRects().length")
    page.locator('#cmTemplateModal [data-tp="close"]').first.click()
    page.wait_for_function("()=>!document.querySelector('#cmTemplateModal')")
    # 回容器首页
    page.locator('#cmHead [data-cm="page:rack"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='rack'")
    page.wait_for_selector('#cmRack #crGrid .cr-cards[data-cards="entity"]')
    print('PASS 三选项卡更名 + 我的模板独立管理页（预览/套用入口、不直接开时间轴）', flush=True)


def test_stopwatch_auto_keyframes(page):
    fresh(page)
    page.evaluate("async()=>{await MW.setMode('stage');await MW.Composer.enter();await MW.Composer.run('page:rack');}")
    page.wait_for_selector('#cmRack #crGrid .cr-cards[data-cards="entity"]')
    role_id = ensure_role(page)
    page.locator(f'#cmRack .cr-card[data-container="{role_id}"] .cr-card-main').dblclick()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-expand').click()
    row = f'#cmTracks .cm-prop-row[data-prop-row="{role_id}:p:x"]'
    page.wait_for_selector(row)
    # 图标可点区域放大，秒表关闭态
    sw = page.locator(f'{row} .cm-stopwatch')
    assert sw.get_attribute('aria-pressed') == 'false'
    size = page.evaluate("""(id)=>{const r=document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x'] .cm-stopwatch`).getBoundingClientRect();return {w:r.width,h:r.height};}""", role_id)
    assert size['w'] >= 18 and size['h'] >= 18, size
    # 开启：当前帧自动生成第一个点；当前帧高亮 .at
    sw.click()
    page.wait_for_function("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);return MW.Features.Scene.PropTracks.has(l,'x',null)&&MW.Features.Scene.PropTracks.entryOf(l,'x',null).keys.length===1;}", arg=role_id)
    page.wait_for_function("(id)=>document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x'] .cm-stopwatch`)?.classList.contains('on')", arg=role_id)
    # 移动播放头到 15 帧，改值：自动追加第二个关键帧，形成真正的两点动画
    page.evaluate("()=>{const inp=document.querySelector('#cmFrame');inp.value='15';inp.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.wait_for_timeout(100)
    val = page.locator(f'{row} .cm-prop-val')
    val.fill('1100')
    val.press('Enter')
    page.wait_for_function("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);const k=MW.Features.Scene.PropTracks.entryOf(l,'x',null)?.keys||[];return k.length===2&&k.some(x=>x.t===0)&&k.some(x=>x.t===15);}", arg=role_id)
    assert page.locator(f'{row} .cm-prop-dot').count() == 2
    poses = page.evaluate("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id),E=MW.SceneEngine;return {a:E.pose(l,0).x,b:E.pose(l,15).x};}", role_id)
    assert poses['a'] != poses['b'], poses
    # 非关键帧帧不亮 .at；关键帧帧亮 .at
    page.evaluate("()=>{const inp=document.querySelector('#cmFrame');inp.value='10';inp.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.wait_for_function("(id)=>!document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x'] .cm-stopwatch`)?.classList.contains('at')", arg=role_id)
    page.evaluate("()=>{const inp=document.querySelector('#cmFrame');inp.value='15';inp.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.wait_for_function("(id)=>document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x'] .cm-stopwatch`)?.classList.contains('at')", arg=role_id)
    # 再次点秒表关闭动画：移除轨道并保留当前值
    sw.click()
    page.wait_for_function("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);return !MW.Features.Scene.PropTracks.has(l,'x',null);}", arg=role_id)
    after = page.evaluate("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id),E=MW.SceneEngine;return {a:E.pose(l,0).x,b:E.pose(l,15).x};}", role_id)
    assert abs(after['a'] - after['b']) < 0.01, after
    print('PASS 属性行秒表：开启自动打点/移动播放头改值追加多点/关键帧高亮/关闭保留当前值', flush=True)


def test_script_entry_and_keyframe_button(page):
    fresh(page)
    page.evaluate("async()=>{await MW.setMode('stage');await MW.Composer.enter();}")
    page.wait_for_function("()=>MW.Composer.active && document.body.dataset.cmPage==='hub'")
    # 把当前演出应用到剧本，得到一条真实的 <compose> 行，随后模拟从剧本入口回演出台。
    page.evaluate("async()=>{await MW.Composer.run('apply');}")
    page.wait_for_function("()=>MW.lines().some(l=>l.trim().startsWith('<compose>:'))", timeout=12000)
    line = page.evaluate("()=>MW.lines().findIndex(l=>l.trim().startsWith('<compose>:'))+1")
    assert line > 0
    page.evaluate("()=>MW.Composer.exit()")
    page.wait_for_function("()=>!MW.Composer.active")
    page.evaluate("async line=>{await MW.setMode('avg');await MW.Composer.edit(line);}", line)
    page.wait_for_function("()=>MW.Composer.active && document.body.dataset.cmPage==='edit'")
    assert page.evaluate("()=>MW.Composer.linkedLine") == line

    # 显式进入时间轴仍可用
    page.evaluate("()=>MW.Composer.run('page:edit')")
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.wait_for_selector('#cmTracks')
    role_id = page.evaluate("()=>{const l=MW.Composer.doc.layers.find(x=>x.type==='角色'||x.type==='常驻立绘');return l?l.id:0;}")
    if not role_id:
        page.locator('#cmHead [data-cm="page:rack"]').click()
        page.wait_for_function("()=>document.body.dataset.cmPage==='rack'")
        page.locator('#cmRack .cr-side [data-cm="rackAdd:角色"]').click()
        page.wait_for_timeout(180)
        new_role = page.evaluate("()=>MW.Composer.doc.layers.find(x=>x.type==='角色').id")
        cb = page.locator(f'#cmRack .cr-flag input[data-use="{new_role}"]')
        if cb.count():
            cb.check()
        else:
            page.evaluate("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);if(l)l.off=false;}", new_role)
        page.wait_for_timeout(180)
        page.locator('#cmRack [data-cm="rackGo"]').click()
        page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
        role_id = page.evaluate("()=>MW.Composer.doc.layers.find(x=>x.type==='角色').id")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    expand = page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-expand')
    page.wait_for_selector(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-expand')
    expand.click()
    row = f'#cmTracks .cm-prop-row[data-prop-row="{role_id}:p:x"]'
    page.wait_for_selector(row)

    def goto(frame):
        page.evaluate("n=>{const inp=document.querySelector('#cmFrame');inp.value=String(n);inp.dispatchEvent(new Event('change',{bubbles:true}));}", frame)
        page.wait_for_timeout(80)

    def keys():
        return page.evaluate("id=>MW.Features.Scene.PropTracks.entryOf(MW.Composer.doc.layers.find(x=>x.id===id),'x',null)?.keys.map(k=>k.t)||[]", role_id)

    key_btn = page.locator(f'{row} .cm-prop-key')
    # ◆ 当前帧打点：第 0 帧首点（自动开动画）→ 25 帧第二点 → 40 帧第三点（全程不改数值）
    goto(0)
    key_btn.click()
    page.wait_for_function("id=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);return (MW.Features.Scene.PropTracks.entryOf(l,'x',null)?.keys||[]).length===1;}", arg=role_id)
    assert keys() == [0], keys()
    goto(25)
    key_btn.click()
    page.wait_for_function("id=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);const k=MW.Features.Scene.PropTracks.entryOf(l,'x',null)?.keys||[];return k.length===2&&k.some(x=>x.t===25);}", arg=role_id)
    assert keys() == [0, 25], keys()
    assert 'at' in (key_btn.get_attribute('class') or '')
    goto(40)
    key_btn.click()
    page.wait_for_function("id=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);const k=MW.Features.Scene.PropTracks.entryOf(l,'x',null)?.keys||[];return k.length===3&&k.some(x=>x.t===40);}", arg=role_id)
    assert keys() == [0, 25, 40], keys()
    # 回到已有第 25 帧再点 ◆：只移除当前帧关键帧，其它点保留
    goto(25)
    key_btn.click()
    page.wait_for_function("id=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);const k=MW.Features.Scene.PropTracks.entryOf(l,'x',null)?.keys||[];return k.length===2&&!k.some(x=>x.t===25);}", arg=role_id)
    assert keys() == [0, 40], keys()
    print('PASS 剧本入口进演出台=容器首页 + ◆ 当前帧打点可连续打多个点/再点移除', flush=True)


def main():
    import tempfile
    tmp = ROOT / '.build-tmp'
    tmp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round58-', dir=tmp) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1500, 'height': 940})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(14000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_function('()=>!!(window.MW?.S.ready && MW.S.doc && MW.S.tl?.segments?.length)')
                if page.locator('#modalRoot.open').count():
                    page.locator('#modalRoot button').last.click()
                test_first_open_home_and_system_templates(page)
                test_tabs_and_my_templates_page(page)
                test_stopwatch_auto_keyframes(page)
                test_script_entry_and_keyframe_button(page)
                page.close()
                browser.close()
                assert not errors, errors
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except Exception:
                proc.kill()
    print('PASS 第五十八轮演出台首页/系统模板/我的模板/AE关键帧交互', flush=True)


if __name__ == '__main__':
    main()
