# -*- coding: utf-8 -*-
"""第四十七轮回归：演出台 AE 化重构。
覆盖：首页容器大厅分区/系统模板线框与悬停微动画、可拖拽数值与算式、系统参数实时预览；
合成标签栏、AE 时间轴图层控制（独奏/混合/父级/重命名/缓动菜单）、逐属性打点与单撤销；
八向控制点/锚点/运动路径/滚轮缩放/空格平移、特效堆栈折叠/参数/码表/拖拽排序、动作预设、
旧工程数据兼容与基础组件纯逻辑。"""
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


def open_rack(page):
    page.set_viewport_size({'width': 1500, 'height': 940})
    page.evaluate("async()=>{await MW.setMode('stage');await MW.Composer.enter();await MW.Composer.run('page:rack');}")
    page.wait_for_selector('#cmRack #crGrid .cr-cards[data-cards="entity"]')
    page.wait_for_timeout(120)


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


def test_rack_hall(page):
    fresh(page)
    open_rack(page)
    role_id = ensure_role(page)
    page.wait_for_function("()=>!!document.querySelector('#cmRack .cr-status.on')")
    # 分区：全部首页只显示容器卡片；系统模板仅在「系统容器」分类显示
    assert page.locator('#cmRack .cr-sec-entity').is_visible()
    assert page.locator('#cmRack .cr-card[data-kind="角色"] .cr-status.on').count() >= 1
    assert page.locator('#cmRack .cr-sec-tpl .cr-sys-template').count() == 0
    page.locator('#cmRack [data-cm="rackGroup:系统"]').click()
    page.wait_for_timeout(180)
    assert page.locator('#cmRack .cr-sec-tpl').is_visible()
    tpl = page.locator('#cmRack .cr-sec-tpl .cr-sys-template')
    assert tpl.count() >= 8, tpl.count()
    seat_tpl = page.locator('#cmRack .cr-sec-tpl .cr-sys-template').filter(has=page.locator('.cr-wire-seat')).first
    assert seat_tpl.count() == 1
    seat_tpl.hover()
    page.wait_for_timeout(80)
    anim = page.evaluate("""()=>{
      const t=document.querySelector('#cmRack .cr-sec-tpl .cr-sys-template');
      const cards=[...document.querySelectorAll('#cmRack .cr-sec-tpl .cr-sys-template')];
      const hit=cards.find(c=>c.querySelector('.cr-wire-seat'));
      if(!hit)return null;
      const seat=hit.querySelector('.cr-wire-seat');
      const cs=getComputedStyle(seat);
      return {name:cs.animationName,delay:cs.animationDelay,duration:cs.animationDuration};
    }""")
    assert anim and anim['name'] != 'none' and '0.4s' in anim['delay'], anim

    # 点击系统模板 → 生成/定位系统容器并打开独立编辑台（带实时预览，不再挤在主面板里）
    page.locator('#cmRack .cr-sec-tpl .cr-sys-template').filter(has_text='三人交替设置与预览').first.click()
    page.wait_for_selector('#cmSysStudio')
    assert page.evaluate("()=>document.querySelector('#cmSysStudio').parentElement===document.body"), '独立界面应挂在 body 而不是主面板内'
    assert page.locator('#cmSysStudio [data-ss-kind]').text_content() == '互动座位'
    page.wait_for_function("()=>[...document.querySelectorAll('#cmRack .cr-card')].some(c=>c.textContent.includes('三人交替设置与预览')&&c.textContent.includes('已启用'))")
    assert page.locator('#cmRack .cr-sec-sys').is_visible()
    page.wait_for_function("""()=>{const c=document.querySelector('#cmSysStudio [data-ss-canvas]');if(!c)return false;const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=400)if(d[i]+d[i+1]+d[i+2]>30)n++;return n>40;}""")
    back = page.locator('#cmSysStudio [data-ss="back"]')
    assert back.evaluate("e=>e.type") == 'text' and back.evaluate("e=>e.hasAttribute('data-scrub')")
    page.locator('#cmSysStudio [data-ss-seat="1"]').click()
    assert page.locator('#cmSysStudio [data-ss-seat="1"]').get_attribute('aria-pressed') == 'true'

    # 算式回车（基础组件：四则运算）+ 指令预览实时更新
    back.fill('45+15')
    back.press('Enter')
    page.wait_for_function("()=>document.querySelector('#cmSysStudio [data-ss-line]').textContent.includes('后退距离=60')")
    assert back.input_value() == '60'

    # 悬浮拖动数值：实时更新参数与指令预览
    box = back.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 + 30, box['y'] + box['height'] / 2, steps=4)
    page.mouse.up()
    page.wait_for_function("()=>document.querySelector('#cmSysStudio [data-ss-line]').textContent.includes('后退距离=75')")
    assert back.input_value() == '75'
    assert page.evaluate("()=>MW.Composer.active && document.body.dataset.cmPage==='rack'")

    # 关闭独立编辑台后参数保留，并可从详情栏重新打开
    page.locator('#cmSysStudio [data-ss-act="close"]').last.click()
    page.wait_for_function("()=>!document.querySelector('#cmSysStudio')")
    assert page.input_value('#crDetails [data-sys="back"]') == '75'
    page.locator('#crDetails [data-cm^="sysStudio:"]').click()
    page.wait_for_selector('#cmSysStudio')
    page.locator('#cmSysStudio [data-ss-act="close"]').last.click()
    page.wait_for_function("()=>!document.querySelector('#cmSysStudio')")
    print('PASS 首页模板大厅：分区/线框悬停微动画/系统模板独立编辑台/可拖拽数值与算式', flush=True)


def test_comp_tabs_timeline_and_fx(page):
    fresh(page)
    open_rack(page)
    role_id = ensure_role(page)
    layer_name = page.evaluate("(id)=>MW.Composer.doc.layers.find(l=>l.id===id).name", role_id)

    # 双击实体卡 → 独立合成标签；首页标签常驻
    page.locator(f'#cmRack .cr-card[data-container="{role_id}"] .cr-card-main').dblclick()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.wait_for_selector(f'#cmTabsBar [data-cm="tabComp:layer:{role_id}"]')
    labels = page.evaluate("()=>[...document.querySelectorAll('#cmTabsBar .cm-comp-tab')].map(b=>b.textContent.trim())")
    assert labels[0] == '首页：容器与模板', labels
    assert any(layer_name in t for t in labels[1:]), labels
    assert page.locator(f'#cmTabsBar .cm-comp-tab.active').text_content().strip().find(layer_name) >= 0

    # 切换首页与图层标签、关闭标签
    page.locator('#cmTabsBar [data-cm="tabComp:home"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='rack'")
    page.locator(f'#cmTabsBar [data-cm="tabComp:layer:{role_id}"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.locator(f'#cmTabsBar [data-cm="closeComp:layer:{role_id}"]').click()
    page.wait_for_function("()=>document.querySelectorAll('#cmTabsBar .cm-comp-tab').length===1")
    assert page.evaluate("()=>document.body.dataset.cmPage==='rack'")
    page.evaluate("(id)=>MW.Composer.run('openComp:'+id)", role_id)
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")

    # 展开图层属性行
    page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-expand').click()
    page.wait_for_selector(f'#cmTracks .cm-prop-row[data-owner="{role_id}"]')
    assert page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-color-tag').count() == 1
    assert page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-row-switches select').count() == 2

    # 独奏：只保留独奏层与其关联
    page.locator(f'#cmTracks [data-cm="solo:{role_id}"]').click()
    page.wait_for_function("(id)=>!!MW.Composer.doc.layers.find(l=>l.id===id)?.extra?.solo", arg=role_id)
    solo = page.evaluate("""(id)=>{
      const d=MW.Composer.doc,plan=MW.SceneEngine.framePlan(d,0);
      const solo=d.layers.filter(l=>l.extra&&l.extra.solo).map(l=>l.id);
      return {solo,shown:plan.shown?plan.shown.map(l=>l.id):null,ids:d.layers.map(l=>l.id),enabled:MW.Containers.enabled(d.layers.find(l=>l.id===id),d)};
    }""", role_id)
    assert role_id in solo['solo'], solo
    if len(solo['ids']) > 1:
        assert solo['shown'] and role_id in solo['shown'] and len(solo['shown']) <= len(solo['ids']), solo
        assert all(x==role_id or solo['shown'].count(x)<=solo['ids'].count(x) for x in solo['shown']), solo
    page.locator(f'#cmTracks [data-cm="solo:{role_id}"]').click()
    page.wait_for_function("(id)=>!MW.Composer.doc.layers.find(l=>l.id===id)?.extra?.solo", arg=role_id)

    # 混合模式、父级绑定
    blend_options = page.evaluate("()=>Object.keys(MW.SceneEngine.blends)")
    assert len(blend_options) >= 2
    target_blend = next((x for x in blend_options if x != '正常'), blend_options[0])
    page.locator(f'#cmTracks [data-row-blend="{role_id}"]').select_option(target_blend)
    page.wait_for_function("([id,v])=>MW.Composer.doc.layers.find(l=>l.id===id)?.blend===v", arg=[role_id, target_blend])
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.evaluate("()=>MW.Composer.run('wrap')")
    group_id = page.evaluate("()=>MW.Composer.doc.layers.find(l=>l.type==='组合')?.id")
    assert group_id
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.wait_for_selector(f'#cmTracks [data-row-parent="{role_id}"]')
    page.locator(f'#cmTracks [data-row-parent="{role_id}"]').select_option(str(group_id))
    page.wait_for_function("([id,g])=>MW.Composer.doc.layers.find(l=>l.id===id)?.parent===g", arg=[role_id, group_id])

    # 双击图层名重命名（桩 prompt）
    page.evaluate("()=>{window.__p47=MW.native.prompt;MW.native.prompt=()=> '改名角色';}")
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').dblclick()
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.name==='改名角色'", arg=role_id)
    page.evaluate("()=>{MW.native.prompt=window.__p47;}")
    page.wait_for_function("(id)=>document.querySelector(`#cmTabsBar [data-cm=\"tabComp:layer:${id}\"]`)?.textContent.includes('改名角色')", arg=role_id)

    # 关键帧右键缓动菜单（AE 标签：缓入缓出 / 缓入 / 缓出 / 线性 / 保持）
    page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-dot').first.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    for label in ['缓入缓出（Easy Ease）', '缓入（Ease In）', '缓出（Ease Out）', '线性（Linear）', '保持（Hold）']:
        assert page.locator('#ctxRoot .ctx-item').filter(has_text=label).count() == 1, label
    page.locator('#ctxRoot').get_by_text('缓入（Ease In）').click()
    page.wait_for_function("(id)=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);return l.keys[0].e==='加速';}", arg=role_id)

    # 逐属性可拖拽数值：拖动只产生一次撤销；松手后单次撤销回到原值
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-prop-row[data-owner=\"${id}\"]`)", arg=role_id)
    xrow = page.locator(f'#cmTracks .cm-prop-row[data-prop-row="{role_id}:p:x"]')
    val = xrow.locator('.cm-prop-val')
    before = page.evaluate("(id)=>{const l=MW.Composer.doc.layers.find(l=>l.id===id);return {head:MW.Composer.head,x:MW.SceneEngine.pose(l,MW.Composer.head).x};}", role_id)
    vb = val.bounding_box()
    page.mouse.move(vb['x'] + vb['width'] - 8, vb['y'] + vb['height'] / 2)
    page.mouse.down()
    page.mouse.move(vb['x'] + vb['width'] - 8 + 36, vb['y'] + vb['height'] / 2, steps=4)
    page.mouse.up()
    page.wait_for_timeout(120)
    after = page.evaluate("([id,head])=>{const l=MW.Composer.doc.layers.find(l=>l.id===id);return MW.SceneEngine.pose(l,head).x;}", [role_id, before['head']])
    assert after != before['x'], (before, after)
    page.evaluate("()=>MW.Composer.undo()")
    page.wait_for_timeout(160)
    restored = page.evaluate("([id,head])=>{const l=MW.Composer.doc.layers.find(l=>l.id===id);return MW.SceneEngine.pose(l,head).x;}", [role_id, before['head']])
    assert restored == before['x'], ('一次拖动应只占一个撤销点', before, after, restored)

    # 算式输入属性值
    val.fill('100+25')
    val.press('Enter')
    page.wait_for_function("([id,head])=>MW.SceneEngine.pose(MW.Composer.doc.layers.find(l=>l.id===id),head).x===125", arg=[role_id, before['head']])
    assert val.input_value() == '125'

    # 动作预设写入关键帧 + 运动路径
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    key_count = page.evaluate("(id)=>MW.Composer.doc.layers.find(l=>l.id===id).keys.length", role_id)
    page.evaluate("()=>MW.Composer.run('motionPreset:jump')")
    page.wait_for_function("([id,n])=>MW.Composer.doc.layers.find(l=>l.id===id).keys.length>n", arg=[role_id, key_count])
    page.wait_for_function("()=>!!document.querySelector('#cmMotionPath path')")

    # 八向控制点 + 锚点
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.wait_for_function("()=>{const e=document.querySelector('#cmSelection');return e&&!e.hidden;}")
    assert page.locator('#cmSelection .cm-h').count() == 9
    assert page.locator('#cmAnchor').count() == 1
    s_before = page.evaluate("(id)=>MW.SceneEngine.pose(MW.Composer.doc.layers.find(l=>l.id===id),MW.Composer.head).s", role_id)
    hb = page.locator('#cmSelection .cm-h-e').bounding_box()
    page.mouse.move(hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] / 2)
    page.mouse.down()
    page.mouse.move(hb['x'] + hb['width'] / 2 + 34, hb['y'] + hb['height'] / 2 + 12, steps=4)
    page.mouse.up()
    page.wait_for_timeout(100)
    s_after = page.evaluate("(id)=>MW.SceneEngine.pose(MW.Composer.doc.layers.find(l=>l.id===id),MW.Composer.head).s", role_id)
    assert s_after != s_before, (s_before, s_after)

    # 滚轮缩放 + 空格拖拽平移 + 重置
    vp = page.locator('#cmViewport').bounding_box()
    cx, cy = vp['x'] + vp['width'] / 2, vp['y'] + vp['height'] / 2
    page.mouse.move(cx, cy)
    page.mouse.wheel(0, -120)
    page.wait_for_timeout(120)
    zoom_txt = page.locator('#cmViewZoom').text_content().strip()
    assert zoom_txt != '100%', zoom_txt
    assert 'scale(' in (page.locator('#cmStage').get_attribute('style') or '')
    page.locator('#cmViewZoom').click()
    page.wait_for_function("()=>document.querySelector('#cmViewZoom').textContent.trim()==='100%'")
    page.keyboard.down('Space')
    page.mouse.move(cx, cy)
    page.mouse.down()
    page.mouse.move(cx + 34, cy + 22, steps=4)
    page.mouse.up()
    page.keyboard.up('Space')
    page.wait_for_timeout(100)
    assert 'translate(' in (page.locator('#cmStage').get_attribute('style') or '')
    page.locator('#cmViewZoom').click()
    page.wait_for_timeout(100)
    assert page.locator('#cmPlay').get_attribute('data-play') != 'true', '空格拖动平移不应触发播放'

    # 右侧卡片去重：时间范围/翻转/关键帧录制/变换数值全部交给时间轴
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    for sel in ['#cmControls [data-cm="flip"]', '#cmControls [data-cm="flipY"]', '#cmControls [data-time]', '#cmControls #cmKeyBtn', '#cmControls [data-cm="fadeIn"]', '#cmControls [data-pose]']:
        assert page.locator(sel).count() == 0, sel
    assert page.locator('#cmControls .cm-fx-card').count() == 0

    # AE 图层挂载特效控件：一个图层可叠加多个特效；折叠/参数/码表/兼容旧 animate/拖拽排序
    page.evaluate("()=>MW.Composer.run('adjust:color.hue')")
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.hue'")
    page.wait_for_selector('#cmControls .cm-fx-card')
    card = page.locator('#cmControls .cm-fx-card.primary')
    assert card.locator('.cm-fx-fold').count() == 1
    assert card.locator('.cm-fx-eye').count() == 1
    assert card.locator('.cm-fx-name').count() == 1
    assert card.locator('.cm-fx-grip').count() == 1
    assert card.locator('[data-cm^="resetFx:"]').count() == 1
    assert card.locator('[data-cm^="dropFx:"]').count() == 1
    assert card.locator('[data-fx-anim]').count() >= 1
    assert card.locator('[data-cm^="propPrev:"][data-cm$=":k:value"]').count() == 1
    assert card.locator('[data-cm^="propKey:"][data-cm$=":k:value"]').count() == 1
    assert card.locator('[data-cm^="propNext:"][data-cm$=":k:value"]').count() == 1
    assert card.locator('input[data-scrub]').count() >= 1
    card.locator('.cm-fx-fold').click()
    page.wait_for_function("()=>document.querySelector('#cmControls .cm-fx-card.primary .cm-fx-body')?.hidden===true")
    card.locator('.cm-fx-fold').click()
    page.wait_for_function("()=>document.querySelector('#cmControls .cm-fx-card.primary .cm-fx-body')?.hidden===false")
    hue_id = page.evaluate("()=>MW.Composer.layer.id")
    page.locator('#cmControls [data-param="value"]').fill('130')
    page.locator('#cmControls [data-param="value"]').press('Enter')
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.p?.value==='130'", arg=hue_id)
    page.locator(f'#cmControls [data-fx-anim="{hue_id}:value"]').click()
    page.wait_for_function("(id)=>!!MW.Composer.doc.layers.find(l=>l.id===id)?.extra?.animTracks?.params?.value", arg=hue_id)
    page.locator(f'#cmControls [data-fx-anim="{hue_id}:value"]').click()
    page.wait_for_function("(id)=>!MW.Composer.doc.layers.find(l=>l.id===id)?.extra?.animTracks?.params?.value", arg=hue_id)

    page.evaluate("()=>MW.Composer.run('adjust:color.saturation')")
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.saturation'")
    order_before = page.evaluate("(id)=>MW.Composer.doc.layers.filter(l=>l.target===id).map(l=>l.fx)", role_id)
    cards = page.locator('#cmControls .cm-fx-card')
    assert cards.count() >= 2, cards.count()
    page.evaluate("""()=>{
      const cards=[...document.querySelectorAll('#cmControls .cm-fx-card')];
      if(cards.length<2)throw new Error('特效堆栈卡片不足 2 个');
      const dt=new DataTransfer();
      cards[1].dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
      cards[0].dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));
      cards[0].dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
      cards[1].dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:dt}));
    }""")
    page.wait_for_function("([id,before])=>MW.Composer.doc.layers.filter(l=>l.target===id).map(l=>l.fx).join()!==before.join()", arg=[role_id, order_before])
    order_after = page.evaluate("(id)=>MW.Composer.doc.layers.filter(l=>l.target===id).map(l=>l.fx)", role_id)
    assert order_after != order_before, (order_before, order_after)
    # 挂载效果默认折叠进图层行：目标行显示 fx 2 角标；fx 子层可展开查看子层
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}'] .cm-row-fx-chip`)", arg=role_id)
    assert 'fx 2' in page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-row-fx-chip').text_content()
    assert page.locator(f'#cmTracks .cm-layer-row[data-row="{hue_id}"]').count() == 0
    fx_chip = f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-row-fx-chip'
    page.locator(fx_chip).click()
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=hue_id)
    page.locator(fx_chip).click()
    print('PASS 合成标签/AE 时间轴/八向控制点/缩放平移/图层挂载特效控件与拖拽排序/右侧卡片去重', flush=True)


def test_compat_and_components(page):
    fresh(page)
    info = page.evaluate("""()=>{
      const C=MW.Features.Composer;
      const old='<compose>:name=old,time=(0,10),data={"版本":2,"schemaVersion":2,"帧率":30,"图层":[{"编号":1,"名称":"bg","类型":"场景","素材":"bg:street","入点":0,"出点":10,"关键帧":[[0,960,540,100,0,100,"平滑"]],"参数":{}},{"编号":2,"名称":"人","类型":"角色","素材":"liu-normal","入点":0,"出点":10,"关键帧":[[0,500,580,100,0,100,"平滑"],[5,600,580,100,0,100,"平滑"]],"参数":{}}]}';
      const d=MW.SceneEngine.decode(old);
      const pose=MW.SceneEngine.pose(d.layers[1],2).x;
      const plan=MW.SceneEngine.framePlan(d,2);
      const rt=MW.SceneEngine.decode(MW.SceneEngine.encode(d));
      const panel=MW.SystemPanels.get('interactive.turn3');
      return {
        pose, layers:plan.layers?.length ?? null,
        rtLayers:rt.layers.length,
        expr:C.ScrubNumber.evalExpr('(10+2)*3',NaN),
        parse:C.ScrubNumber.parseNumber('20+5',{getAttribute:()=>null,dataset:{step:'1'}},0),
        wire:C.RackHall.wireframeHTML(panel||{preview:{seats:3}}),
        presets:C.AePanels.motionPresets.length,
        keys:C.AePanels.motionKeys('jump',30,{x:0,y:0,s:100}).length,
        curves:Object.keys(MW.SceneEngine.curves).length
      };
    }""")
    assert 500 < info['pose'] < 600, info
    assert info['rtLayers'] == 2, info
    assert info['expr'] == 36 and info['parse'] == 25, info
    assert 'data-wire="seats"' in info['wire'] and 'data-count="3"' in info['wire'], info
    assert info['presets'] >= 4 and info['keys'] >= 2 and info['curves'] >= 4, info
    # 逐属性轨道（第45轮）在旧数据之外仍可独立使用且不破坏默认 pose
    info2 = page.evaluate("""()=>{
      const E=MW.SceneEngine,d=E.decode('<compose>:name=t,time=(0,10),data={"版本":2,"schemaVersion":2,"帧率":30,"图层":[{"编号":1,"名称":"人","类型":"角色","素材":"liu-normal","入点":0,"出点":10,"关键帧":[[0,500,580,100,0,100,"平滑"],[9,600,580,100,0,100,"平滑"]],"参数":{},"animTracks":{"y":{"keys":[{"t":0,"v":300,"e":"平滑","kid":"a"},{"t":9,"v":300,"e":"平滑","kid":"b"}]}}}]}');
      const l=d.layers[0];
      return {x0:E.pose(l,0).x,x9:E.pose(l,9).x,y5:E.pose(l,5).y};
    }""")
    assert info2 == {'x0': 500, 'x9': 600, 'y5': 300}, info2
    print('PASS 旧模板数据兼容/可拖拽数值算式/线框与动作预设纯逻辑', flush=True)


def run():
    TMP = ROOT / '.build-tmp'
    TMP.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round47-', dir=TMP) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1500, 'height': 940})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(16000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_function('()=>!!(window.MW?.S.ready && MW.S.doc && MW.S.tl?.segments?.length)')
                if page.locator('#modalRoot.open').count():
                    page.locator('#modalRoot button').last.click()
                test_compat_and_components(page)
                test_rack_hall(page)
                test_comp_tabs_timeline_and_fx(page)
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
        print(f'FAIL round47_stage_ae: {exc}', flush=True)
        raise
