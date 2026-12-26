# -*- coding: utf-8 -*-
"""第五十六轮回归：演出台面板复杂度收敛与 AE 心智对齐。

覆盖：
1. 系统交互模板独立编辑台（全屏弹窗 + 实时预览：互动座位 / 声音波形 / 真实画面合成），参数实时更新与写回；
2. 素材工具箱效果统一为独立特效图层（不在目标图层右侧堆叠控件、不折叠子层），支持开关/排序/区间/参数；
3. 右侧卡片去重：入出点、翻转、关键帧录制、变换数值全部交给时间轴；
4. 水平/垂直翻转收口为预设效果（效果预设 / FX 控制台 / 右键预设），旧 flip/flipKeys 仅保兼容渲染；
5. 时间轴空白区右键仿 AE「新建图层」：调整图层 / 纯色图层 / 空对象（可作父级控制点）。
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


def nonempty_canvas(page, selector, step=400, threshold=40):
    page.wait_for_function("""([sel,step,th])=>{
      const c=document.querySelector(sel);if(!c)return false;
      const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let n=0;for(let i=0;i<d.length;i+=step)if(d[i]+d[i+1]+d[i+2]>30)n++;
      return n>th;
    }""", arg=[selector, step, threshold])


def test_system_template_studio(page):
    fresh(page)
    open_rack(page)
    page.locator('#cmHead [data-cm="page:templates"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='templates'")
    page.locator('#cmRack [data-cm="tplTab:sys"]').click()
    page.wait_for_timeout(180)
    tpl = page.locator('#cmRack .cr-sys-template')
    assert tpl.count() >= 8, tpl.count()

    # 1) 互动模板 → 独立编辑台 + 实时座位预览
    tpl.filter(has_text='三人交替设置与预览').first.click()
    page.wait_for_selector('#cmSysStudio')
    assert page.evaluate("()=>document.querySelector('#cmSysStudio').parentElement===document.body")
    assert page.locator('#cmSysStudio [data-ss-kind]').text_content() == '互动座位'
    nonempty_canvas(page, '#cmSysStudio [data-ss-canvas]')
    page.locator('#cmSysStudio [data-ss-seat="1"]').click()
    assert page.locator('#cmSysStudio [data-ss-seat="1"]').get_attribute('aria-pressed') == 'true'
    page.select_option('#cmSysStudio [data-ss="weaken"]', 'blur')
    page.wait_for_function("()=>document.querySelector('#cmSysStudio [data-ss-line]').textContent.includes('弱化=模糊')")
    page.locator('#cmSysStudio [data-ss="back"]').fill('60')
    page.locator('#cmSysStudio [data-ss="back"]').press('Enter')
    page.wait_for_function("()=>document.querySelector('#cmSysStudio [data-ss-line]').textContent.includes('后退距离=60')")
    # 关闭后切回「编辑容器」校验参数仍保留在系统容器上，再回「模板总览 → 系统规则」测下一张
    page.locator('#cmSysStudio [data-ss-act="close"]').last.click()
    page.wait_for_function("()=>!document.querySelector('#cmSysStudio')")
    page.locator('#cmHead [data-cm="page:rack"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='rack'")
    page.locator('#cmRack .cr-card').filter(has_text='三人交替设置与预览').first.click()
    assert page.input_value('#crDetails [data-sys="back"]') == '60'
    page.locator('#cmHead [data-cm="page:templates"]').click()
    page.wait_for_function("()=>document.body.dataset.cmPage==='templates'")
    page.locator('#cmRack [data-cm="tplTab:sys"]').click()
    page.wait_for_timeout(180)
    tpl = page.locator('#cmRack .cr-sys-template')

    # 2) 声音模板 → 参数驱动波形示意
    tpl.filter(has_text='全局变声').first.click()
    page.wait_for_selector('#cmSysStudio')
    assert page.locator('#cmSysStudio [data-ss-kind]').text_content() == '声音示意'
    nonempty_canvas(page, '#cmSysStudio [data-ss-canvas]')
    page.locator('#cmSysStudio [data-ss="mix"]').fill('40')
    page.locator('#cmSysStudio [data-ss="mix"]').press('Enter')
    page.wait_for_function("()=>document.querySelector('#cmSysStudio [data-ss-line]').textContent.includes('强度=40')")
    page.locator('#cmSysStudio [data-ss-act="close"]').last.click()
    page.wait_for_function("()=>!document.querySelector('#cmSysStudio')")

    # 3) 画面效果模板 → SceneEngine 真实合成预览
    tpl.filter(has_text='老电影').first.click()
    page.wait_for_selector('#cmSysStudio')
    assert page.locator('#cmSysStudio [data-ss-kind]').text_content() == '画面效果'
    page.wait_for_function("()=>document.querySelector('#cmSysStudio [data-ss-canvas]')?.dataset?.rendered==='1'")
    assert page.evaluate("()=>!document.querySelector('#cmSysStudio [data-ss-canvas]').dataset.error")
    nonempty_canvas(page, '#cmSysStudio [data-ss-canvas]', step=800, threshold=20)
    page.locator('#cmSysStudio [data-ss="amount"]').fill('1.2')
    page.locator('#cmSysStudio [data-ss="amount"]').press('Enter')
    page.wait_for_function("()=>document.querySelector('#cmSysStudio [data-ss-line]').textContent.includes('老电影')")
    page.locator('#cmSysStudio [data-ss-act="close"]').last.click()
    page.wait_for_function("()=>!document.querySelector('#cmSysStudio')")
    print('PASS 系统交互模板独立编辑台 + 互动/声音/画面三类实时预览', flush=True)


def test_independent_effect_layers(page):
    fresh(page)
    open_rack(page)
    role_id = ensure_role(page)
    page.locator(f'#cmRack .cr-card[data-container="{role_id}"] .cr-card-main').dblclick()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)

    # 右侧卡片去重：不再重复渲染时间范围 / 翻转 / 关键帧录制 / 变换数值，常规图层无内嵌特效堆栈
    for sel in ['#cmControls [data-cm="flip"]', '#cmControls [data-cm="flipY"]', '#cmControls [data-time]',
                '#cmControls #cmKeyBtn', '#cmControls [data-cm="fadeIn"]', '#cmControls [data-pose]']:
        assert page.locator(sel).count() == 0, sel
    assert page.locator('#cmControls .cm-fx-card').count() == 0

    # AE 图层挂载特效控件：一个图层可叠加多个特效控件（左侧堆栈），快捷挂载收纳进 ≡ 菜单
    page.locator('#cmControls .cm-fx-menu > summary').click()
    assert page.locator('#cmControls [data-cm="adjust:color.hue"]').count() == 1, '特效控件菜单应提供特效控件挂载入口'
    page.locator('#cmControls [data-cm="adjust:color.hue"]').click()
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.hue'")
    hue = page.evaluate("()=>MW.Composer.layer.id")
    hue_target = page.evaluate("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.target", hue)
    assert hue_target == role_id, (hue_target, role_id)
    assert page.locator('#cmControls .cm-fx-card').count() == 1

    page.locator('#cmControls .cm-fx-menu > summary').click()
    page.locator('#cmControls [data-cm="adjust:color.saturation"]').click()
    page.wait_for_function("()=>MW.Composer.layer?.fx==='color.saturation'")
    sat = page.evaluate("()=>MW.Composer.layer.id")
    assert page.evaluate("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.target", sat) == role_id
    page.wait_for_function("()=>document.querySelectorAll('#cmControls .cm-fx-card').length===2")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    assert page.locator('#cmControls .cm-fx-card').count() == 2, '选中容器图层应同时看到挂载的多个特效控件'

    # 时间轴折叠挂载的调色子层：目标行显示 fx 2；fx 子层按钮可展开/收起
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}'] .cm-row-fx-chip`)", arg=role_id)
    assert 'fx 2' in page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-row-fx-chip').text_content()
    assert page.locator(f'#cmTracks .cm-layer-row[data-row="{hue}"]').count() == 0
    assert page.locator(f'#cmTracks .cm-layer-row[data-row="{sat}"]').count() == 0
    fx_chip = f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-row-fx-chip'
    page.locator(fx_chip).click()
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=hue)
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=sat)

    # 开关（特效卡片眼睛）与排序（earlier/later 或拖拽）
    page.locator(f'#cmControls .cm-fx-card[data-fx-card="{hue}"] .cm-fx-eye').click()
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.hidden===true", arg=hue)
    page.locator(f'#cmControls .cm-fx-card[data-fx-card="{hue}"] .cm-fx-eye').click()
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.hidden===false", arg=hue)
    before = page.evaluate("(id)=>MW.Composer.doc.layers.filter(l=>l.target===id).map(l=>l.fx)", role_id)
    page.evaluate("(id)=>MW.Composer.run('earlier:'+id)", sat)
    after = page.evaluate("(id)=>MW.Composer.doc.layers.filter(l=>l.target===id).map(l=>l.fx)", role_id)
    assert after != before, (before, after)

    # 参数编辑仍在图层挂载的特效控件上
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", hue)
    page.wait_for_selector('#cmControls .cm-fx-card.primary')
    page.locator('#cmControls [data-param="value"]').fill('120')
    page.locator('#cmControls [data-param="value"]').press('Enter')
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.p?.value==='120'", arg=hue)

    # 时间轴区间控制：展开 fx 子层后在时间轴裁剪效果子层区间
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", sat)
    page.evaluate("()=>{const inp=document.querySelector('#cmFrame');inp.value='10';inp.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.evaluate("()=>MW.Composer.run('markOut')")
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.b===11", arg=sat)
    page.evaluate("()=>MW.Composer.undo()")
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.b===MW.Composer.doc.n", arg=sat)
    page.locator(fx_chip).click()
    print('PASS AE 图层挂载特效控件（多特效堆叠/折叠 fx 子层/开关/排序/参数/区间）+ 右侧卡片去重', flush=True)


def test_flip_presets(page):
    fresh(page)
    open_rack(page)
    role_id = ensure_role(page)
    page.locator(f'#cmRack .cr-card[data-container="{role_id}"] .cr-card-main').dblclick()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)

    # 效果预设里的变换预设（默认全部折叠，先展开「常用与变换预设」或按关键词检索）
    page.locator('#cmLibrary [data-cm="libTab:效果预设"]').click()
    page.locator('#cmSearch').fill('水平翻转')
    page.wait_for_selector('#cmEffects [data-cm="fx:transform.flipX"]')
    assert page.locator('#cmControls [data-cm=flip]').count() == 0 and page.locator('#cmControls [data-cm=flipY]').count() == 0
    page.locator('#cmEffects [data-cm="fx:transform.flipX"]').click()
    page.locator('#cmLibrary [data-fxp-clear]').click()
    page.wait_for_function("()=>MW.Composer.layer?.fx==='transform.flipX'")
    info = page.evaluate("""()=>{const l=MW.Composer.layer;return {id:l.id,type:l.type,target:l.target,a:l.a,b:l.b,n:MW.Composer.doc.n,name:l.name};}""")
    assert info['type'] == '效果' and info['target'] == 0 and info['a'] == 0 and info['b'] == info['n'] and info['name'] == '水平翻转', info
    flip_id = info['id']
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks .cm-layer-row[data-row='${id}']`)", arg=flip_id)

    # 翻转效果真实镜像像素 + 可独立停用
    pixels = page.evaluate("""(fid)=>{
      const E=MW.SceneEngine,A=MW.Stage.compositeTools;
      const mk=o=>Object.assign({id:0,parent:0,type:'',name:'',src:'',fx:'',target:0,off:false,hidden:false,lock:false,flip:false,flipY:false,flipKeys:[],blend:'正常',a:0,b:10,p:{},keys:[E.numKey(0,960,540,100,0,100)],extra:{}},o);
      const base={schemaVersion:2,name:'flip',n:10,fps:30,layers:[mk({id:1,type:'场景',src:'bg:street',a:0,b:10})]};
      const withFx={...base,layers:[base.layers[0],mk({id:2,type:'效果',name:'水平翻转',fx:'transform.flipX',target:0,a:0,b:10})]};
      const g=document.createElement('canvas').getContext('2d');g.canvas.width=1920;g.canvas.height=1080;
      const prev=A.paintBg;
      try{
        A.paintBg=z=>{z.fillStyle='#f04013';z.fillRect(0,0,960,1080);z.fillStyle='#1390f0';z.fillRect(960,0,960,1080)};
        E.render(g,base,0,false,'t');const b1=[...g.getImageData(300,540,1,1).data],b2=[...g.getImageData(1620,540,1,1).data];
        E.render(g,withFx,0,false,'t');const f1=[...g.getImageData(300,540,1,1).data],f2=[...g.getImageData(1620,540,1,1).data];
        withFx.layers[1].hidden=true;E.render(g,withFx,0,false,'t');const off=[...g.getImageData(300,540,1,1).data];
        return {baseLeft:b1,baseRight:b2,flipLeft:f1,flipRight:f2,off};
      }finally{A.paintBg=prev}
    }""", flip_id)
    assert pixels['baseLeft'] == [240, 64, 19, 255] and pixels['baseRight'] == [19, 144, 240, 255], pixels
    assert pixels['flipLeft'] == pixels['baseRight'] and pixels['flipRight'] == pixels['baseLeft'], pixels
    assert pixels['off'] == pixels['baseLeft'], pixels

    # FX 控制台也能搜到翻转预设
    page.locator('#cmViewport').click(position={'x': 20, 'y': 20})
    page.keyboard.press('Control+Space')
    page.wait_for_selector('#cmFxConsole .cm-fxc-input')
    page.locator('#cmFxConsole .cm-fxc-input').fill('翻转')
    page.wait_for_function("()=>[...document.querySelectorAll('#cmFxConsole .cm-fxc-item')].some(x=>x.textContent.includes('水平翻转'))&&[...document.querySelectorAll('#cmFxConsole .cm-fxc-item')].some(x=>x.textContent.includes('垂直翻转'))")
    page.keyboard.press('Escape')
    page.wait_for_function("()=>!document.querySelector('#cmFxConsole')")

    # 图层右键菜单也可添加预设效果
    page.locator(f'#cmTracks [data-layer-name="{role_id}"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot').get_by_text('添加预设效果 ▸').click()
    page.wait_for_function("()=>[...document.querySelectorAll('#ctxRoot .ctx-item')].some(b=>b.textContent.includes('垂直翻转'))")
    page.locator('#ctxRoot').get_by_text('垂直翻转（预设效果）').click()
    page.wait_for_function("()=>MW.Composer.doc.layers.some(l=>l.fx==='transform.flipY')")
    print('PASS 翻转预设化（效果预设 / FX 控制台 / 图层右键）+ 真实镜像渲染', flush=True)


def test_timeline_context_menu_new_layers(page):
    fresh(page)
    open_rack(page)
    role_id = ensure_role(page)
    page.locator(f'#cmRack .cr-card[data-container="{role_id}"] .cr-card-main').dblclick()
    page.wait_for_function("()=>document.body.dataset.cmPage==='edit'")
    page.wait_for_timeout(120)

    def open_empty_menu():
        page.evaluate("""()=>{
          const sheet=document.querySelector('#cmTracks .cm-sheet');
          sheet.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:520,clientY:320,button:2}));
        }""")
        page.wait_for_selector('#ctxRoot .ctx-menu')

    # 1) 新建 ▸ 纯色图层（Solid Layer）
    open_empty_menu()
    page.locator('#ctxRoot').get_by_text('新建图层 ▸').first.click()
    page.wait_for_function("()=>[...document.querySelectorAll('#ctxRoot .ctx-item')].some(b=>b.textContent.includes('纯色图层'))")
    page.locator('#ctxRoot').get_by_text('纯色图层（Solid Layer）').click()
    page.wait_for_function("()=>MW.Composer.doc.layers.some(l=>l.name.startsWith('纯色图层'))")
    solid = page.evaluate("()=>{const l=MW.Composer.doc.layers.find(x=>x.name.startsWith('纯色图层'));return {id:l.id,type:l.type,src:l.src,a:l.a,b:l.b,n:MW.Composer.doc.n};}")
    assert solid['type'] == '场景' and solid['src'] == '#ffffff' and solid['a'] == 0 and solid['b'] == solid['n'], solid
    page.wait_for_selector('#cmControls [data-solid-color]')
    page.evaluate("()=>{const el=document.querySelector('#cmControls [data-solid-color]');el.value='#3366cc';el.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.wait_for_function("(id)=>MW.Composer.doc.layers.find(l=>l.id===id)?.src==='#3366cc'", arg=solid['id'])
    pix = page.evaluate("""(sid)=>{
      const E=MW.SceneEngine,d=MW.Composer.doc,doc=structuredClone(d);
      doc.layers=doc.layers.filter(l=>l.id===sid).map(l=>Object.assign(l,{a:0,b:10}));
      const g=document.createElement('canvas').getContext('2d');g.canvas.width=1920;g.canvas.height=1080;
      E.render(g,doc,0,false,'t');return [...g.getImageData(960,540,1,1).data];
    }""", solid['id'])
    assert pix == [51, 102, 204, 255], pix

    # 2) 新建 ▸ 调整图层（Adjustment Layer）
    open_empty_menu()
    page.locator('#ctxRoot').get_by_text('新建图层 ▸').first.click()
    page.locator('#ctxRoot').get_by_text('调整图层（Adjustment Layer）').click()
    page.wait_for_function("()=>MW.Composer.layer?.fx==='adjust.layer'")
    # 第 80 轮起新调整图层默认为空（不自带 6 条内置滑块）
    assert page.locator('#cmControls [data-param="exposure"]').count() == 0

    # 3) 新建 ▸ 空对象（Null Object），可被其它图层设为父级联动
    open_empty_menu()
    page.locator('#ctxRoot').get_by_text('新建图层 ▸').first.click()
    page.locator('#ctxRoot').get_by_text('空对象（Null Object）').click()
    page.wait_for_function("()=>MW.Composer.layer?.extra?.nullObject===true")
    nul = page.evaluate("()=>{const l=MW.Composer.layer;return {id:l.id,type:l.type,name:l.name};}")
    assert nul['type'] == '组合' and nul['name'].startswith('空对象'), nul
    assert page.locator('#cmControls .cm-adjust-note').count() >= 1
    assert page.locator('#cmControls [data-cm^="inside:"]').count() == 0, '空对象不应显示进入组合按钮'
    page.wait_for_function("(id)=>!!document.querySelector(`#cmTracks [data-row-parent='${id}']`)", arg=role_id)
    page.locator(f'#cmTracks [data-row-parent="{role_id}"]').select_option(str(nul['id']))
    page.wait_for_function("([r,n])=>MW.Composer.doc.layers.find(l=>l.id===r)?.parent===n", arg=[role_id, nul['id']])
    # 空对象移动后子层跟随（父级变换矩阵生效）且渲染不报错
    follow = page.evaluate("""([r,n])=>{
      const E=MW.SceneEngine,d=MW.Composer.doc;
      const obj=d.layers.find(l=>l.id===n);obj.keys=[E.numKey(0,500,300,100,0,100)];
      const g=document.createElement('canvas').getContext('2d');g.canvas.width=1920;g.canvas.height=1080;
      let err='';try{E.render(g,d,0,false,'t')}catch(e){err=String(e.message||e)}
      const child=d.layers.find(l=>l.id===r);
      return {err,parent:child.parent,shown:E.framePlan(d,0).shown.some(l=>l.id===r)};
    }""", [role_id, nul['id']])
    assert not follow['err'] and follow['parent'] == nul['id'] and follow['shown'], follow
    print('PASS 时间轴空白区右键新建：调整图层 / 纯色图层 / 空对象（父级联动）', flush=True)


def run():
    import tempfile
    TMP = ROOT / '.build-tmp'
    TMP.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round56-', dir=TMP) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1500, 'height': 940})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(12000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_function('()=>!!(window.MW?.S.ready && MW.S.doc && MW.S.tl?.segments?.length)')
                if page.locator('#modalRoot.open').count():
                    page.locator('#modalRoot button').last.click()
                test_system_template_studio(page)
                test_independent_effect_layers(page)
                test_flip_presets(page)
                test_timeline_context_menu_new_layers(page)
                page.close()
                browser.close()
                assert not errors, errors
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except Exception:
                proc.kill()
    print('PASS 第五十六轮演出台面板收敛与 AE 心智对齐', flush=True)


if __name__ == '__main__':
    run()
