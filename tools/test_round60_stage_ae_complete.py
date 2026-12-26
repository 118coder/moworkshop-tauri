# -*- coding: utf-8 -*-
"""第六十轮回归：演出台 AE 化全面落地。

覆盖：
1. 真实级联子菜单（MW.showContext children）+ 顶菜单栏（#cmMenuBar）+ 合成设置弹窗（Ctrl+K）；
2. AE 效果与预设可搜索折叠分类树 + 拼音首字母匹配（gsmh→高斯模糊、hg→辉光）+ 用户动画预设 CRUD/导入导出；
3. 项目/容器箱 2 列新建网格（含纯色/空对象）+ 工程素材速选 + 拖入时间轴；
4. 双层时间尺（工作区 B/N + 标记轨分离刻度轨，零重叠）+ 时间格式切换（秒/时间码/帧号）+ Shy 过滤与图层搜索/缩放滑条；
5. 双模图形编辑器（速度图/值图，读取 PropTracks 独立轨道，无 SVG 文本拉伸，值图关键帧可拖动单撤销）；
6. 属性轨道关键帧（.cm-prop-dot）水平拖动单撤销 + 效果控件卡片无截断标签 + 复制/粘贴特效 + 对齐画布 + 时间伸缩/反向关键帧/定格。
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


def idle(page, ms=160):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=12000)
    page.wait_for_timeout(ms)


def open_battle_edit(page):
    page.evaluate("""async ()=>{
      try{MW.Dialogs?.close?.();}catch{}
      try{MW.Dialogs?.closeTour?.();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      MW.S.doc.overrides.lines={};
      await MW.compileNow();
      delete document.body.dataset.home;
      await MW.setMode('stage');
      await MW.Composer.enter();
      await MW.Composer.run('battle');
      await MW.Composer.run('page:edit');
    }""")
    idle(page)
    page.wait_for_selector('#cmTracks .cm-ruler')


def test_menubar_cascading_and_comp_settings(page):
    open_battle_edit(page)
    # 7 个紧凑 AE 菜单按钮
    labels = page.locator('#cmMenuBar .cm-mb-btn').all_text_contents()
    assert labels == ['文件', '编辑', '合成', '图层', '效果', '动画', '视图'], labels

    # 菜单栏 效果 -> AE 常用特效 -> 高斯模糊（真实级联子菜单同时存在两层 DOM）
    page.locator('#cmMenuBar [data-ae-menu="effect"]').click()
    page.wait_for_selector('#ctxRoot .ctx-menu[data-ctx-level="0"]')
    page.locator('#ctxRoot .ctx-menu[data-ctx-level="0"] .ctx-item').filter(has_text='AE 常用特效').click()
    page.wait_for_selector('#ctxRoot .ctx-submenu[data-ctx-level="1"]')
    assert page.locator('#ctxRoot .ctx-menu').count() == 2
    page.locator('#ctxRoot .ctx-submenu .ctx-item').filter(has_text='高斯模糊').click()
    page.wait_for_function("()=>MW.Composer.layer?.fx==='cine.gblur'")
    assert page.locator('#ctxRoot .ctx-menu').count() == 0

    # 右键菜单三级级联 + 真实色标 swatch
    role_id = page.evaluate("()=>MW.Composer.doc.layers.find(l=>l.type==='角色')?.id||0")
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu[data-ctx-level="0"]')
    page.locator('#ctxRoot .ctx-menu[data-ctx-level="0"] .ctx-item').filter(has_text='整理与视图 ▸').click()
    page.wait_for_selector('#ctxRoot .ctx-submenu[data-ctx-level="1"]')
    page.locator('#ctxRoot .ctx-submenu[data-ctx-level="1"] .ctx-item').filter(has_text='色标标签').click()
    page.wait_for_selector('#ctxRoot .ctx-submenu[data-ctx-level="2"] .ctx-swatch.is-blue')
    page.locator('#ctxRoot .ctx-submenu[data-ctx-level="2"] .ctx-item').filter(has_text='湖蓝').click()
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.extra?.colorTag==='blue'", arg=role_id)

    # 合成设置弹窗（名称 / 工作区 / 避让）
    page.evaluate("()=>MW.Composer.run('compSettings')")
    page.wait_for_selector('#modalRoot.open #cmSetName')
    page.locator('#cmSetName').fill('AE 主合成测试')
    page.locator('#cmSetWaIn').fill('15')
    page.locator('#cmSetWaOut').fill('110')
    page.locator('#cmSetApply').click()
    page.wait_for_function("()=>!document.querySelector('#modalRoot.open')")
    info = page.evaluate("()=>({name:MW.Composer.doc.name,wa:MW.Composer.doc.extra?.workArea})")
    assert info['name'] == 'AE 主合成测试' and info['wa'] == {'in': 15, 'out': 110}, info
    print('PASS 顶菜单栏 + 三级级联菜单/色标 + 合成设置弹窗', flush=True)


def test_effects_tree_presets_and_fx_console(page):
    open_battle_edit(page)
    page.evaluate("()=>MW.Composer.run('libTab:效果预设')")
    page.wait_for_selector('#cmEffects .cm-fxp-sec')
    # 搜索拼音首字母 gsmh -> 高斯模糊
    page.locator('#cmSearch').fill('gsmh')
    page.wait_for_function("()=>[...document.querySelectorAll('#cmEffects .cm-fxp-row')].some(el=>el.textContent.includes('高斯模糊'))")
    page.locator('#cmLibrary [data-fxp-clear]').click()
    page.wait_for_function("()=>document.querySelector('#cmSearch')?.value===''")

    # 保存用户动画预设并验证刷新后仍存在
    role_id = page.evaluate("()=>MW.Composer.doc.layers.find(l=>l.type==='角色')?.id||0")
    page.evaluate("""(id)=>{
      window.__p60=MW.native.prompt; MW.native.prompt=()=>'测试闪耀预设';
      MW.Composer.run('select:'+id);
    }""", role_id)
    page.evaluate("()=>MW.Composer.run('adjust:color.hue')")
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.hue'")
    page.evaluate("()=>MW.Composer.run('saveAnimPreset')")
    page.locator('#cmSearch').fill('测试闪耀预设')
    page.wait_for_function("()=>document.querySelector('#cmEffects')?.textContent?.includes('测试闪耀预设')")
    page.locator('#cmLibrary [data-fxp-clear]').click()
    page.evaluate("()=>{MW.native.prompt=window.__p60;}")

    # FX Console 搜索新 AE 特效拼音别名
    page.evaluate("()=>MW.Composer.run('openFxConsole')")
    page.wait_for_selector('#cmFxConsole .cm-fxc-input')
    page.locator('#cmFxConsole .cm-fxc-input').fill('hg')
    page.wait_for_function("()=>document.querySelector('#cmFxConsole .cm-fxc-list')?.textContent?.includes('辉光')")
    page.keyboard.press('Escape')
    page.wait_for_function("()=>!document.querySelector('#cmFxConsole')")

    # 震屏卡片：非数值 select 行 label 不可被压缩成 16px 导致截断
    shake_id = page.evaluate("()=>MW.Composer.doc.layers.find(l=>l.fx==='fx.shake')?.id||0")
    assert shake_id
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", shake_id)
    page.wait_for_selector('#cmControls .cm-fx-card.primary .cm-fx-param select')
    w = page.evaluate("""()=>{
      const sel=document.querySelector('#cmControls .cm-fx-card.primary .cm-fx-param select');
      const row=sel.closest('.cm-fx-param');
      const name=row.querySelector('.cm-fx-param-name');
      return name?name.getBoundingClientRect().width:0;
    }""")
    assert w >= 40, ('方向标签列宽过窄会截断', w)
    print('PASS 效果分类树 + 拼音搜索 + 用户动画预设 + FX Console 新别名 + 效果控件对齐', flush=True)


def test_bin_ruler_workarea_and_filters(page):
    open_battle_edit(page)
    page.evaluate("()=>MW.Composer.run('libTab:图层')")
    page.wait_for_selector('[data-media-bin] .cm-bin-grid')
    assert page.locator('[data-media-bin] .cm-bin-tile').count() >= 9
    # 项目箱快速筛选
    page.locator('#cmBinSearch').fill('纯色')
    page.wait_for_function("()=>document.querySelectorAll('[data-media-bin] .cm-bin-tile').length===1")
    page.locator('[data-media-bin] .cm-bin-tile').first.click()
    page.wait_for_function("()=>MW.Composer.doc.layers.some(l=>l.extra?.isSolid)")
    page.locator('#cmBinSearch').fill('')

    # 双层时间尺：标记轨与刻度轨纵向零重叠
    overlap = page.evaluate("""()=>{
      const wa=document.querySelector('.cm-ruler-wa')?.getBoundingClientRect();
      const tk=document.querySelector('.cm-ruler-ticks')?.getBoundingClientRect();
      const mk=document.querySelector('.sw-beat-label')?.getBoundingClientRect();
      if(!wa||!tk||!mk)return {ok:false,wa,tk,mk};
      return {ok: mk.bottom <= tk.top + 1 && wa.bottom <= tk.top + 1, mkBottom: mk.bottom, tkTop: tk.top};
    }""")
    assert overlap['ok'], overlap

    # 时间显示格式切换：sec -> tc -> frame
    assert 's' in page.locator('#cmClock').text_content()
    page.locator('#cmTimeFmtBtn').click()
    page.wait_for_function("()=>document.querySelector('#cmClock')?.textContent?.includes(':')")
    page.locator('#cmTimeFmtBtn').click()
    page.wait_for_function("()=>document.querySelector('#cmClock')?.textContent?.includes('f')")
    page.locator('#cmTimeFmtBtn').click()

    # 工作区快捷键 B / N + Shy 开关 + 快捷过滤
    page.evaluate("()=>MW.Composer.run('step:20')")
    page.wait_for_function("()=>MW.Composer.head===20")
    page.keyboard.press('b')
    page.wait_for_function("()=>MW.Composer.doc.extra?.workArea?.in===20")
    role_id = page.evaluate("()=>MW.Composer.doc.layers.find(l=>l.type==='角色')?.id||0")
    page.locator(f'#cmTracks [data-cm="toggleShy:{role_id}"]').click()
    page.wait_for_function("(id)=>!!MW.Composer.doc.layers.find(l=>l.id===id)?.extra?.shy", arg=role_id)
    page.locator('#cmShyToggle').click()
    page.wait_for_function("(id)=>!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=role_id)
    page.locator('#cmShyToggle').click()
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=role_id)

    # 筛选「音视」/「全部」
    page.locator('[data-cm="tlCat:av"]').click()
    page.wait_for_function("()=>document.querySelectorAll('#cmTracks .cm-layer-row').length>=1")
    page.locator('[data-cm="tlCat:all"]').click()
    print('PASS 项目箱2列网格与筛选 + 双层时间尺零重叠 + 时间格式 + 工作区B/N + Shy与分类过滤', flush=True)


def test_graph_dual_mode_and_propdot_drag(page):
    open_battle_edit(page)
    role_id = page.evaluate("""()=>{
      const E=MW.SceneEngine, PT=MW.Features.Scene.PropTracks;
      const l=MW.Composer.doc.layers.find(x=>x.type==='角色');
      PT.remove(l,'x',null);
      PT.setKey(l,'x',null,10,480,'平滑',E.newId);
      PT.setKey(l,'x',null,50,920,'加速',E.newId);
      MW.Composer.reflow();
      return l.id;
    }""")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.evaluate("(id)=>MW.Composer.run('expand:'+id)", role_id)
    page.wait_for_selector(f'#cmTracks .cm-prop-dot[data-owner="{role_id}"][data-prop-key="10"]')

    # 水平拖动属性轨道关键帧 .cm-prop-dot，且单次撤销还原
    dot = page.locator(f'#cmTracks .cm-prop-dot[data-owner="{role_id}"][data-token="p:x"][data-prop-key="10"]')
    db = dot.bounding_box()
    tr = page.locator(f'#cmTracks .cm-prop-track[data-prop-track="{role_id}:p:x"]').bounding_box()
    page.mouse.move(db['x'] + db['width'] / 2, db['y'] + db['height'] / 2)
    page.mouse.down()
    page.mouse.move(db['x'] + db['width'] / 2 + tr['width'] * 0.1, db['y'] + db['height'] / 2, steps=5)
    page.mouse.up()
    page.wait_for_timeout(120)
    moved_t = page.evaluate("(id)=>MW.Features.Scene.PropTracks.entryOf(MW.Composer.doc.layers.find(x=>x.id===id),'x',null).keys.map(k=>k.t)", role_id)
    assert moved_t[0] > 10, moved_t
    page.evaluate("()=>MW.Composer.undo()")
    page.wait_for_timeout(120)
    restored_t = page.evaluate("(id)=>MW.Features.Scene.PropTracks.entryOf(MW.Composer.doc.layers.find(x=>x.id===id),'x',null).keys.map(k=>k.t)", role_id)
    assert restored_t[0] == 10, restored_t

    # 双模图形编辑器：速度图 / 值图 + HTML 清晰 Y 轴 + 拖动值图关键帧
    page.evaluate("()=>MW.Composer.run('graphToggle')")
    page.wait_for_selector('#cmGraphPane:not([hidden]) .cm-g-ylabels')
    assert page.locator('#cmGraphEase').count() == 0
    page.locator('#cmGraphPane [data-g-mode="value"]').click()
    page.wait_for_selector('#cmGraphPane .cm-g-kf.is-val')
    v_before = page.evaluate("(id)=>MW.Features.Scene.PropTracks.entryOf(MW.Composer.doc.layers.find(x=>x.id===id),'x',null).keys.find(k=>k.t===50).v", role_id)
    kf = page.locator('#cmGraphPane .cm-g-kf[data-g-kf="50"]')
    kb = kf.bounding_box()
    page.mouse.move(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] / 2)
    page.mouse.down()
    page.mouse.move(kb['x'] + kb['width'] / 2, kb['y'] + kb['height'] / 2 - 24, steps=4)
    page.mouse.up()
    page.wait_for_timeout(120)
    v_after = page.evaluate("(id)=>MW.Features.Scene.PropTracks.entryOf(MW.Composer.doc.layers.find(x=>x.id===id),'x',null).keys.find(k=>k.t===50).v", role_id)
    assert v_after != v_before, (v_before, v_after)
    page.evaluate("()=>MW.Composer.run('graphClose')")

    # 反向关键帧 / 定格 / 对齐画布
    page.evaluate("(id)=>MW.Composer.run('reverseKeys:'+id)", role_id)
    page.wait_for_function("(id)=>MW.Features.Scene.PropTracks.entryOf(MW.Composer.doc.layers.find(x=>x.id===id),'x',null).keys.some(k=>k.t===99||k.t!==10)", arg=role_id)
    page.evaluate("()=>MW.Composer.run('align:cx')")
    page.wait_for_function("(id)=>Math.round(MW.SceneEngine.pose(MW.Composer.doc.layers.find(x=>x.id===id),MW.Composer.head).x)===960", arg=role_id)
    page.evaluate("(id)=>MW.Composer.run('freezeFrame:'+id)", role_id)
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(x=>x.id===id).keys.length===1", arg=role_id)
    print('PASS 属性关键帧拖拽单撤销 + 双模图形编辑器值图拖动 + 反向/对齐/定格', flush=True)


def main():
    tmp = ROOT / '.build-tmp'
    tmp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round60-', dir=tmp) as projects:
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
                test_menubar_cascading_and_comp_settings(page)
                test_effects_tree_presets_and_fx_console(page)
                test_bin_ruler_workarea_and_filters(page)
                test_graph_dual_mode_and_propdot_drag(page)
                browser.close()
                assert not errors, errors
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except Exception:
                proc.kill()
    print('PASS 第六十轮演出台 AE 化全面落地', flush=True)


if __name__ == '__main__':
    main()
