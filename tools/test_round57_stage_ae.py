# -*- coding: utf-8 -*-
"""第五十七轮回归：演出台与时间轴优化。

覆盖：
1. 容器/详情/检查器切换不把滚动视口强制拉回顶部；
2. 红框冗余工具按钮清理（入点/出点/打点/缓动/复制帧/粘贴帧/fx 控制台/fx 子层），
   fx 子层改由图层行 fx N 角标点击切换，快捷键入口保留；
3. 缓动迁入关键帧右键菜单（缓入缓出 / 缓入 / 缓出 / 线性 / 保持…），F9/Shift+F9 仍可用；
4. 时间轴标记（Marker）添加/定位/编辑/删除/右键菜单，上一/下一标记；
5. 关键帧/逐帧跳转（J/K、PageUp/PageDown、Shift 步进、Home/End）与图层右键菜单（跳入出点/移到播放头/关键帧导航）。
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


def idle(page, ms=160):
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


def open_rack(page):
    page.set_viewport_size({'width': 1500, 'height': 940})
    page.evaluate("async()=>{await MW.setMode('stage');await MW.Composer.enter();await MW.Composer.run('page:rack');}")
    page.wait_for_selector('#cmRack #crGrid .cr-cards[data-cards="entity"]')
    page.wait_for_timeout(140)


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
        page.wait_for_timeout(160)
    return role['id']


def open_edit(page):
    fresh(page)
    open_rack(page)
    role_id = ensure_role(page)
    page.locator(f'#cmRack .cr-card[data-container="{role_id}"] .cr-card-main').dblclick()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.wait_for_selector(f'#cmTracks .cm-layer-row[data-row="{role_id}"]')
    return role_id


def set_frame(page, frame):
    page.evaluate("""(f)=>{const inp=document.querySelector('#cmFrame');inp.value=String(f);inp.dispatchEvent(new Event('change',{bubbles:true}));}""", frame)
    page.wait_for_timeout(80)


def head(page):
    return page.evaluate("()=>MW.Composer.head")


def test_scroll_preservation(page):
    fresh(page)
    open_rack(page)
    # 保证网格有足够卡片可切换并可滚动（示例工程容器少时补足；模板区也会撑高 scrollHeight，需看实体卡片数）
    for _ in range(16):
        st = page.evaluate("()=>{const g=document.querySelector('#crGrid');return {cards:document.querySelectorAll('#crGrid .cr-card').length,sh:g.scrollHeight,ch:g.clientHeight};}")
        if st['cards'] >= 8 and st['sh'] > st['ch'] + 80:
            break
        page.evaluate("async()=>{await MW.Composer.run('rackAdd:文字');}")
        page.wait_for_timeout(100)
    page.wait_for_timeout(140)
    before = page.evaluate("()=>{const g=document.querySelector('#crGrid');g.scrollTop=Math.min(220,Math.max(0,g.scrollHeight-g.clientHeight));return {top:g.scrollTop,max:g.scrollHeight-g.clientHeight};}")
    assert before['max'] > 40 and before['top'] > 20, before
    page.wait_for_timeout(80)

    # 点击另一个可见容器卡片：网格与详情滚动位置都不应跳回顶部
    target = page.evaluate("""()=>{
      const g=document.querySelector('#crGrid'),cur=MW.Composer.doc.layers.find(l=>l.id===document.querySelector('#crGrid .cr-card')?.dataset?.container);
      const gr=g.getBoundingClientRect();
      const cards=[...document.querySelectorAll('#crGrid .cr-card')].filter(c=>{const r=c.getBoundingClientRect();return r.top>=gr.top-2&&r.bottom<=gr.bottom+2;});
      const pick=cards.find(c=>String(c.dataset.container)!==String(cur?.id))||cards[0];
      return pick?pick.dataset.container:null;
    }""")
    assert target, '未找到可点击的容器卡片'
    det_before = page.evaluate("()=>{const d=document.querySelector('#crDetails');d.scrollTop=Math.min(90,Math.max(0,d.scrollHeight-d.clientHeight));return d.scrollTop;}")
    page.locator(f'#cmRack .cr-card[data-container="{target}"] .cr-card-main').click()
    page.wait_for_timeout(180)
    after = page.evaluate("()=>({grid:document.querySelector('#crGrid').scrollTop,det:document.querySelector('#crDetails').scrollTop})")
    assert abs(after['grid'] - before['top']) <= 2, ('切换容器后网格不应跳顶', before, after)
    assert abs(after['det'] - det_before) <= 2, ('切换容器后详情不应跳顶', det_before, after)

    # 进入时间轴：选中不同图层时，右侧检查器滚动位置保持（强制小高度以稳定触发滚动）
    role_id = ensure_role(page)
    page.locator(f'#cmRack .cr-card[data-container="{role_id}"] .cr-card-main').dblclick()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    ids = page.evaluate("()=>{const d=MW.Composer.doc;return d.layers.filter(l=>MW.Containers.enabled(l,d)).map(l=>l.id);}")
    assert len(ids) >= 2, ids
    page.evaluate("""(ids)=>{
      MW.Composer.run('select:'+ids[0]);
      MW.Composer.run('inspTab:props');
      const box=document.querySelector('#cmControls');
      box.style.maxHeight='120px';
    }""", ids)
    page.wait_for_timeout(160)
    sc_before = page.evaluate("()=>{const b=document.querySelector('#cmControls .cm-insp-body');b.scrollTop=Math.min(55,Math.max(0,b.scrollHeight-b.clientHeight));return b.scrollTop;}")
    assert sc_before >= 10, sc_before
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", ids[1])
    page.wait_for_timeout(160)
    sc_after = page.evaluate("()=>document.querySelector('#cmControls .cm-insp-body').scrollTop")
    assert abs(sc_after - sc_before) <= 2, ('切换图层后检查器不应跳顶', sc_before, sc_after)
    print('PASS 切换容器/图层保持滚动位置（网格/详情/检查器）', flush=True)


def test_playhead_scrub(page):
    open_edit(page)
    n = page.evaluate("()=>MW.Composer.doc.n")

    # 1) 时间尺按住拖动
    ruler = page.locator('.cm-ruler .cm-track').bounding_box()
    assert ruler and ruler['width'] > 200, ruler
    y = ruler['y'] + ruler['height'] / 2
    page.mouse.move(ruler['x'] + ruler['width'] * 0.15, y)
    page.mouse.down()
    page.mouse.move(ruler['x'] + ruler['width'] * 0.62, y, steps=6)
    page.wait_for_function("()=>document.body.classList.contains('cm-scrubbing')")
    tip = page.locator('#cmScrubTip').text_content()
    assert '帧' in tip and 's' in tip, tip
    page.mouse.up()
    page.wait_for_function("()=>!document.body.classList.contains('cm-scrubbing')")
    h1 = head(page)
    assert h1 > n * 0.4, (h1, n)

    # 2) 时间轴下方空白区按住拖动（红框所指：不压在轨道/片段上也能拖播放头）
    tr = page.locator('#cmTracks').bounding_box()
    y2 = tr['y'] + tr['height'] - 28
    x0 = ruler['x'] + ruler['width'] * 0.25
    page.mouse.move(x0, y2)
    page.mouse.down()
    page.mouse.move(ruler['x'] + ruler['width'] * 0.78, y2, steps=6)
    page.mouse.up()
    h2 = head(page)
    assert h2 > n * 0.55 and abs(h2 - h1) > 2, (h1, h2, n)

    # 3) 拖播放头顶部手柄（始终固定在时间尺上，竖向滚动也够得到）
    grip = page.locator('#cmScrubGrip').bounding_box()
    assert grip and grip['width'] >= 12 and grip['height'] >= 20, grip
    gx, gy = grip['x'] + grip['width'] / 2, grip['y'] + grip['height'] / 2
    page.mouse.move(gx, gy)
    page.mouse.down()
    page.mouse.move(gx - 120, gy, steps=5)
    page.mouse.up()
    h3 = head(page)
    assert h3 < h2 - 2, (h2, h3)
    # 4) 手柄与播放头对齐；片段/关键帧拖拽未被播放头手柄抢走
    align = page.evaluate("()=>{const n=document.querySelector('#cmNeedle').getBoundingClientRect(),g=document.querySelector('#cmScrubGrip').getBoundingClientRect();return {n:n.left,c:g.left+g.width/2};}")
    assert abs(align['n'] - align['c']) <= 4, align
    page.locator(f'#cmTracks .cm-layer-row').first.click()
    print('PASS 播放头拖拽（时间尺 / 空白区 / 顶部手柄 + 拖动提示）', flush=True)


def test_cleanup_and_fx_chip(page):
    role_id = open_edit(page)
    # 红框内 8 个冗余工具按钮全部删除，入口改由快捷键/右键/角标承接
    for sel in ['#cmFxConsoleBtn', '#cmShowFxRows', '#composer .cm-tools [data-cm="markIn"]', '#composer .cm-tools [data-cm="markOut"]',
                '#composer .cm-tools [data-cm="key"]', '#composer .cm-tools [data-cm="easyEase"]', '#composer .cm-tools [data-cm="copyKey"]',
                '#composer .cm-tools [data-cm="pasteKey"]', '#composer .cm-tools [data-cm="fxConsole"]']:
        assert page.locator(sel).count() == 0, sel
    # AE 式：工具条不再放大号文字「关键帧/标记」导航组，改由属性行 ◀ ◆ ▶ 与快捷键承担
    for act in ['prevKey', 'nextKey', 'prevMarker', 'nextMarker']:
        assert page.locator(f'#composer .cm-tools [data-cm="{act}"]').count() == 0, act
    # 挂两个调色特效 → 目标行 fx 2 角标；点击角标展开/收起 fx 子层（不占工具栏）
    page.evaluate("()=>MW.Composer.run('adjust:color.hue')")
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.hue'")
    hue = page.evaluate("()=>MW.Composer.layer.id")
    page.evaluate("()=>MW.Composer.run('adjust:color.saturation')")
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.saturation'")
    sat = page.evaluate("()=>MW.Composer.layer.id")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}'] .cm-row-fx-chip`)", arg=role_id)
    chip = page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-row-fx-chip')
    assert 'fx 2' in chip.text_content()
    assert page.locator(f'#cmTracks .cm-layer-row[data-row="{hue}"]').count() == 0
    chip.click()
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=hue)
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=role_id)
    assert 'on' in (chip.get_attribute('class') or '')
    # 右键菜单也能切换 fx 子层
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot').get_by_text('整理与视图 ▸').click()
    page.wait_for_function("()=>[...document.querySelectorAll('#ctxRoot .ctx-item')].some(b=>b.textContent.includes('收起 FX 子层'))")
    page.locator('#ctxRoot .ctx-item').filter(has_text='收起 FX 子层').click()
    page.wait_for_function("(id)=>!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=hue)
    assert 'on' not in (page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-row-fx-chip').get_attribute('class') or '')
    assert page.locator(f'#cmTracks .cm-layer-row[data-row="{sat}"]').count() == 0
    # FX 控制台仍可由 Ctrl+Space 打开
    page.locator('#cmViewport').click(position={'x': 12, 'y': 12})
    page.keyboard.press('Control+Space')
    page.wait_for_selector('#cmFxConsole .cm-fxc-input')
    page.keyboard.press('Escape')
    page.wait_for_function("()=>!document.querySelector('#cmFxConsole')")
    print('PASS 冗余按钮清理 + fx N 角标/右键切换子层 + 快捷键入口保留', flush=True)


def test_keyframe_easing_menu(page):
    role_id = open_edit(page)
    # 用真实打点命令在 0 / 20 帧建立关键帧
    set_frame(page, 0)
    page.evaluate("()=>MW.Composer.run('key')")
    set_frame(page, 20)
    page.evaluate("()=>MW.Composer.run('key')")
    page.wait_for_selector(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-dot[data-key="0"]')

    dot = page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-dot[data-key="0"]')
    dot.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    items = page.locator('#ctxRoot .ctx-item').all_text_contents()
    joined = ' | '.join(items)
    for label in ['缓入缓出（Easy Ease）', '缓入（Ease In）', '缓出（Ease Out）', '线性（Linear）', '保持（Hold）', '急停（Snap）', '弹跳（Bounce）']:
        assert label in joined, (label, items)
    page.locator('#ctxRoot .ctx-item').filter(has_text='缓入（Ease In）').click()
    page.wait_for_function("(id)=>{const k=MW.Composer.doc.layers.find(l=>l.id===id).keys.find(k=>k.t===0);return k&&k.e==='加速';}", arg=role_id)
    # 再次打开：当前缓动有 ✓ 标记
    page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-dot[data-key="0"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    assert page.locator('#ctxRoot .ctx-item').filter(has_text='✓ 缓入（Ease In）').count() == 1
    # 转线性
    page.locator('#ctxRoot .ctx-item').filter(has_text='线性（Linear）').click()
    page.wait_for_function("(id)=>{const k=MW.Composer.doc.layers.find(l=>l.id===id).keys.find(k=>k.t===0);return k&&k.e==='匀速';}", arg=role_id)
    # F9 应用 Easy Ease（平滑）
    set_frame(page, 0)
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click()
    page.keyboard.press('F9')
    page.wait_for_function("(id)=>{const k=MW.Composer.doc.layers.find(l=>l.id===id).keys.find(k=>k.t===0);return k&&k.e==='平滑';}", arg=role_id)
    # 属性轨道关键帧右键同样有缓动菜单（预置分离轨道 x，首帧为线性，便于验证改为 Easy Ease）
    page.evaluate("""(id)=>{
      const E=MW.SceneEngine,PT=MW.Features.Scene.PropTracks,l=MW.Composer.doc.layers.find(x=>x.id===id);
      PT.remove(l,'x',null);
      PT.setKey(l,'x',null,0,960,'匀速',E.newId);
      PT.setKey(l,'x',null,20,1000,'平滑',E.newId);
      MW.Composer.reflow();
    }""", role_id)
    page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-expand').click()
    # AE 式「变换」组：可折叠、重置，五个属性行带 ◀ stopwatch ▶ 与蓝值
    group_sel = f'#cmTracks .cm-prop-group-row[data-prop-group="{role_id}"]'
    page.wait_for_selector(group_sel)
    assert '变换' in page.locator(group_sel).text_content()
    assert page.locator(f'{group_sel} [data-cm="resetTransform:{role_id}"]').count() == 1
    for tok in ['p:x', 'p:y', 'p:s', 'p:r', 'p:o']:
        assert page.locator(f'#cmTracks .cm-prop-row.in-transform[data-prop-row="{role_id}:{tok}"]').count() == 1, tok
    # 属性行上一/下一关键帧按钮直接跳播放头（x 轨道已有 0/20 两帧）
    set_frame(page, 0)
    prev_x = page.locator(f'#cmTracks [data-cm="propPrev:{role_id}:p:x"]')
    next_x = page.locator(f'#cmTracks [data-cm="propNext:{role_id}:p:x"]')
    assert prev_x.is_disabled() and next_x.is_enabled()
    next_x.click()
    page.wait_for_function("()=>MW.Composer.head===20")
    assert prev_x.is_enabled() and next_x.is_disabled()
    prev_x.click()
    page.wait_for_function("()=>MW.Composer.head===0")
    # 折叠变换组隐藏属性行，再展开恢复；重置按钮回默认值
    page.locator(f'{group_sel} [data-cm="toggleTransform:{role_id}"]').click()
    page.wait_for_function("(id)=>!document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x']`)", arg=role_id)
    page.locator(f'{group_sel} [data-cm="toggleTransform:{role_id}"]').click()
    page.wait_for_selector(f'#cmTracks .cm-prop-row[data-prop-row="{role_id}:p:x"]')
    # 重置按钮：回到中心、100%、0°、100% 并清掉独立变换轨道
    page.locator(f'{group_sel} [data-cm="resetTransform:{role_id}"]').click()
    page.wait_for_function("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id),k=MW.SceneEngine.pose(l,MW.Composer.head);return k.x===960&&k.y===540&&k.s===100&&k.r===0&&k.o===100;}", arg=role_id)
    # 再种入 x 轨道用于属性轨道右键缓动测试
    page.evaluate("""(id)=>{
      const E=MW.SceneEngine,PT=MW.Features.Scene.PropTracks,l=MW.Composer.doc.layers.find(x=>x.id===id);
      PT.setKey(l,'x',null,0,960,'匀速',E.newId);
      PT.setKey(l,'x',null,20,1000,'平滑',E.newId);
      MW.Composer.reflow();
    }""", role_id)
    page.wait_for_selector(f'#cmTracks .cm-prop-row[data-prop-row="{role_id}:p:x"] .cm-prop-dot[data-prop-key="0"]')
    prop_dot = page.locator(f'#cmTracks .cm-prop-row[data-prop-row="{role_id}:p:x"] .cm-prop-dot[data-prop-key="0"]')
    prop_dot.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    assert page.locator('#ctxRoot .ctx-item').filter(has_text='缓入缓出（Easy Ease）').count() == 1
    page.locator('#ctxRoot .ctx-item').filter(has_text='缓入缓出（Easy Ease）').click()
    page.wait_for_function("(id)=>document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x'] .cm-prop-dot`)?.dataset.ease==='平滑'", arg=role_id)
    print('PASS 关键帧右键缓动菜单（AE 标签/当前标记/属性轨道）+ F9', flush=True)


def test_markers_navigation_and_menus(page):
    role_id = open_edit(page)
    # 确定性关键帧：5 / 25 帧
    page.evaluate("""(id)=>{
      const E=MW.SceneEngine,l=MW.Composer.doc.layers.find(x=>x.id===id);
      l.keys=[E.numKey(5,960,540,100,0,100,'平滑'),E.numKey(25,1000,540,100,0,100,'平滑')];
      MW.Composer.doc.markers=[];
      MW.Composer.reflow();
    }""", role_id)
    page.wait_for_selector(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-dot[data-key="5"]')

    # 1) 工具栏「添加标记」打开对话框：名称 + 帧号可编辑
    page.evaluate("()=>MW.Composer.run('beat')")
    page.wait_for_selector('#modalBox #swBeatName')
    page.locator('#modalBox #swBeatName').fill('开场')
    page.locator('#modalBox #swBeatFrame').fill('8')
    page.locator('#modalBox #swBeatSave').click()
    page.wait_for_function("()=>!document.querySelector('#modalRoot.open')")
    page.wait_for_function("()=>MW.Composer.doc.markers.some(m=>m.t===8&&m.name==='开场')")
    # 空白区右键菜单在指定帧添加
    page.evaluate("()=>MW.Composer.run('addMarkerAt:24')")
    page.wait_for_selector('#modalBox #swBeatName')
    page.locator('#modalBox #swBeatName').fill('中段')
    page.locator('#modalBox #swBeatSave').click()
    page.wait_for_function("()=>MW.Composer.doc.markers.length===2")
    assert page.evaluate("()=>MW.Composer.doc.markers.map(m=>m.t)") == [8, 24]
    page.wait_for_selector('.sw-beat-label[data-beat-frame="8"]')
    page.wait_for_selector('.sw-beat-label[data-beat-frame="24"]')

    # 2) 点击标记定位 + 当前标记高亮
    page.locator('.sw-beat-label[data-beat-frame="24"]').click()
    page.wait_for_function("()=>MW.Composer.head===24")
    assert page.locator('.sw-beat-label[data-beat-frame="24"]').get_attribute('class').find('at') >= 0
    page.locator('.sw-beat-label[data-beat-frame="8"]').click()
    page.wait_for_function("()=>MW.Composer.head===8")
    # 上一/下一标记（按钮 + Shift+M / Ctrl+Shift+M）
    page.keyboard.press('Shift+M')
    page.wait_for_function("()=>MW.Composer.head===24")
    page.keyboard.press('Control+Shift+M')
    page.wait_for_function("()=>MW.Composer.head===8")

    # 3) 标记右键菜单：编辑（改名/改帧）
    page.locator('.sw-beat-label[data-beat-frame="8"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    for label in ['跳转到标记', '编辑标记…', '删除标记']:
        assert page.locator('#ctxRoot .ctx-item').filter(has_text=label).count() == 1, label
    page.locator('#ctxRoot .ctx-item').filter(has_text='编辑标记…').click()
    page.wait_for_selector('#modalBox #swBeatName')
    page.locator('#modalBox #swBeatName').fill('开场改')
    page.locator('#modalBox #swBeatFrame').fill('12')
    page.locator('#modalBox #swBeatSave').click()
    page.wait_for_function("()=>MW.Composer.doc.markers.some(m=>m.t===12&&m.name==='开场改')")
    page.wait_for_selector('.sw-beat-label[data-beat-frame="12"]')
    # 删除标记
    # 删除标记
    page.locator('.sw-beat-label[data-beat-frame="24"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot .ctx-item').filter(has_text='删除标记').click()
    page.wait_for_function("()=>MW.Composer.doc.markers.length===1&&MW.Composer.doc.markers[0].t===12")

    # 4) 时间轴空白右键菜单精简后保留新建图层 / 全选可见图层 / 撤销 / 重做（标记操作通过工具栏与快捷键完成）
    page.evaluate("""()=>{
      const sheet=document.querySelector('#cmTracks .cm-sheet');
      sheet.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:520,clientY:320,button:2}));
    }""")
    page.wait_for_selector('#ctxRoot .ctx-menu')
    joined = ' | '.join(page.locator('#ctxRoot .ctx-item').all_text_contents())
    assert '新建图层' in joined and '全选可见图层' in joined, joined
    assert '撤销' in joined and '重做' in joined, joined
    page.keyboard.press('Escape')
    page.wait_for_function("()=>!document.querySelector('#ctxRoot .ctx-menu')")

    # 5) 关键帧跳转：J/K、PageUp/PageDown、Shift 十帧、Home/End
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click()
    page.keyboard.press('Home')
    page.wait_for_function("()=>MW.Composer.head===0")
    page.keyboard.press('k')
    page.wait_for_function("()=>MW.Composer.head===5")
    page.keyboard.press('k')
    page.wait_for_function("()=>MW.Composer.head===25")
    page.keyboard.press('j')
    page.wait_for_function("()=>MW.Composer.head===5")
    page.keyboard.press('PageDown')
    page.wait_for_function("()=>MW.Composer.head===6")
    page.keyboard.press('Shift+PageDown')
    page.wait_for_function("()=>MW.Composer.head===16")
    page.keyboard.press('PageUp')
    page.wait_for_function("()=>MW.Composer.head===15")
    page.keyboard.press('End')
    page.wait_for_function("(n)=>MW.Composer.head===n", arg=page.evaluate("()=>MW.Composer.doc.n-1"))
    page.keyboard.press('Home')
    page.wait_for_function("()=>MW.Composer.head===0")
    page.keyboard.press('k')
    page.wait_for_function("()=>MW.Composer.head===5")
    page.keyboard.press('k')
    page.wait_for_function("()=>MW.Composer.head===25")
    page.keyboard.press('j')
    page.wait_for_function("()=>MW.Composer.head===5")

    # 6) 图层右键菜单：关键帧导航 / 跳入出点 / 移到播放头
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot').get_by_text('整理与视图 ▸').click()
    page.wait_for_function("()=>[...document.querySelectorAll('#ctxRoot .ctx-item')].some(b=>b.textContent.includes('下一关键帧'))")
    page.locator('#ctxRoot .ctx-item').filter(has_text='下一关键帧').click()
    page.wait_for_function("()=>MW.Composer.head===25")

    a0 = page.evaluate("(id)=>MW.Composer.doc.layers.find(l=>l.id===id).a", role_id)
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot').get_by_text('排列与时间 ▸').click()
    page.wait_for_function("()=>[...document.querySelectorAll('#ctxRoot .ctx-item')].some(b=>b.textContent.includes('把图层移到播放头'))")
    page.locator('#ctxRoot .ctx-item').filter(has_text='跳到图层入点').click()
    page.wait_for_function("(a)=>MW.Composer.head===a", arg=a0)

    set_frame(page, 10)
    # 缩出可平移余量（角色默认铺满整段时无法右移，移到播放头会被夹到 0）
    page.evaluate("""(id)=>{const d=MW.Composer.doc,l=d.layers.find(x=>x.id===id);l.b=Math.min(l.b,Math.max(30,Math.min(60,d.n-15)));l.keys=l.keys.filter(k=>k.t<l.b);MW.Composer.reflow();}""", role_id)
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot').get_by_text('排列与时间 ▸').click()
    page.wait_for_function("()=>[...document.querySelectorAll('#ctxRoot .ctx-item')].some(b=>b.textContent.includes('把图层移到播放头'))")
    page.locator('#ctxRoot .ctx-item').filter(has_text='把图层移到播放头').click()
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id).a===10", arg=role_id)
    print('PASS 标记增删改查/高亮/跳转 + 关键帧逐帧跳转 + 图层右键时间操作', flush=True)


def main():
    import tempfile
    tmp = ROOT / '.build-tmp'
    tmp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round57-', dir=tmp) as projects:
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
                test_scroll_preservation(page)
                test_playhead_scrub(page)
                test_cleanup_and_fx_chip(page)
                test_keyframe_easing_menu(page)
                test_markers_navigation_and_menus(page)
                page.close()
                browser.close()
                assert not errors, errors
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except Exception:
                proc.kill()
    print('PASS 第五十七轮演出台与时间轴优化', flush=True)


if __name__ == '__main__':
    main()
