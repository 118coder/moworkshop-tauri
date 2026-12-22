# -*- coding: utf-8 -*-
"""2026-12-23 第三十一轮回归：20 条前端优化（容器设置 1-15 + 通用 16-20）。

覆盖：
1 舞台即时预览/拖动/滚轮/双击复位；2 多选与批量单撤销点；3 卡片信息 chips；4 筛选/搜索/排序/最近/收藏；
5 快捷属性与校验；6 系统容器独立统计/属性标题；7 增量卡片 DOM + 焦点/滚动保持 + 懒缩略图；
8 术语文案；9 键盘导航/aria-live/焦点；10 响应式/密度/栏宽持久化；11 拖拽排序与素材箱替换；
12 空态三步/模板；13 最近使用/收藏；14 缺失素材提示/引用计数/共享替换；15 视觉状态/反馈；
16 统一 UIState 空/错/进度/校验；17 命令面板与快捷键表；18 脏状态/数值校验；19 死样式清理/主题 token；
20 性能与无障碍基线指标输出（1440×900 与 1100×720）。
"""
import json, os, re, socket, subprocess, tempfile, time, traceback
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
REPORT = ROOT / 'qa-report'
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tNA\tNA\tNA\t0\t0\n崔允\tdefault\tNA\tNA\tNA\t0\t0"


def start_server(projects):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
    proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    url = f'http://127.0.0.1:{port}/'
    for _ in range(120):
        try:
            urlopen(url, timeout=1).close(); return proc, url
        except OSError:
            time.sleep(.1)
    proc.kill(); raise RuntimeError('测试服务未就绪')


def idle(page):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=15000)
    page.wait_for_timeout(160)


def fresh(page, rgl=None):
    page.evaluate("""async ({rgl,chars})=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      if(rgl!=null)d.rgl=rgl;
      if(chars!=null)d.chars=chars;
      d.overrides.lines={};
      await MW.compileNow();
    }""", {'rgl': rgl or '<background>:white\n[柳在宽]:第一句测试\n[柳在宽]:第二句测试', 'chars': CHARS})
    idle(page)


def open_rack(page):
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.evaluate("async()=>{await MW.setMode('stage'); await MW.Composer.enter(); await MW.Composer.run('page:rack');}")
    page.wait_for_selector('#cmRack #crGrid')
    page.wait_for_selector('#cmRack .cr-side', state='attached')
    page.wait_for_timeout(120)


def add_container(page, type_name='角色'):
    page.locator(f'#cmRack .cr-side [data-cm="rackAdd:{type_name}"]').click()
    page.wait_for_timeout(180)


def card(page, kind=None, name=None):
    loc = page.locator('#cmRack .cr-card')
    if kind:
        loc = loc.filter(has=page.locator('.cr-kind', has_text=kind))
    if name:
        loc = loc.filter(has=page.locator('.cr-name', has_text=name))
    return loc.first


def stub_confirm(page, result=True):
    page.evaluate("(ans)=>{window.__confirmCalls=0;MW.native.confirm=async()=>{window.__confirmCalls++;return !!ans;};}", result)


def test_preview_drag_props(page):
    ev = page.evaluate
    fresh(page)
    open_rack(page)
    add_container(page, '角色')
    c = card(page, '角色')
    c.locator('.cr-card-main').click()
    page.wait_for_timeout(300)
    info = ev("""()=>{
      const c=document.querySelector('#crPreviewCanvas');if(!c)return null;
      const ctx=c.getContext('2d'),d=ctx.getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>0)n++;
      return {rendered:c.dataset.rendered,error:c.dataset.error,nonEmpty:n,quick:document.querySelectorAll('#crDetails [data-cr-quick]').length,chips:document.querySelectorAll('[data-container] .cr-chip').length,ref:document.querySelector('#crDetails [data-cr-ref]')?.textContent||''};
    }""")
    assert info and info['rendered'] == '1' and not info['error'] and info['nonEmpty'] > 1000, info
    assert info['quick'] >= 5 and info['chips'] >= 4, info
    box = page.locator('#crPreviewCanvas').bounding_box()
    before = ev("()=>{const l=MW.Composer.doc.layers.find(l=>l.type==='角色');return MW.SceneEngine.pose(l,MW.Composer.head);}")
    page.mouse.move(box['x'] + box['width'] * .5, box['y'] + box['height'] * .5)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] * .56, box['y'] + box['height'] * .56, steps=6)
    page.mouse.up()
    page.wait_for_timeout(220)
    after = ev("()=>{const l=MW.Composer.doc.layers.find(l=>l.type==='角色');return MW.SceneEngine.pose(l,MW.Composer.head);}")
    assert abs(after['x'] - before['x']) > 20 and abs(after['y'] - before['y']) > 20, (before, after)
    assert ev("()=>{const l=MW.Composer.doc.layers.find(l=>l.type==='角色');return l.keys.some(k=>k.t===MW.Composer.head);}"), '拖动应记录预览帧关键帧'
    # 一次拖动只产生一次撤销
    ev("()=>MW.Composer.undo()")
    page.wait_for_timeout(200)
    undo = ev("()=>{const l=MW.Composer.doc.layers.find(l=>l.type==='角色');return Math.round(MW.SceneEngine.pose(l,MW.Composer.head).x);}")
    assert abs(undo - round(before['x'])) <= 1, (before, undo)
    # 重新选中并滚轮缩放
    card(page, '角色').locator('.cr-card-main').click()
    page.wait_for_timeout(220)
    box = page.locator('#crPreviewCanvas').bounding_box()
    page.mouse.move(box['x'] + box['width'] * .5, box['y'] + box['height'] * .5)
    page.mouse.wheel(0, -100)
    page.wait_for_timeout(180)
    scaled = ev("()=>Math.round(MW.SceneEngine.pose(MW.Composer.doc.layers.find(l=>l.type==='角色'),MW.Composer.head).s)")
    assert scaled >= 105, scaled
    # 快捷属性：越界校验 + 正常修改 + 脏状态
    inp = page.locator('#crDetails [data-cr-quick="x"]')
    inp.fill('99999'); inp.press('Enter'); page.wait_for_timeout(150)
    assert inp.get_attribute('aria-invalid') == 'true' or page.locator('.ui-field-error').count() > 0, '越界应提示'
    inp.fill('700'); inp.press('Enter'); page.wait_for_timeout(180)
    assert abs(ev("()=>MW.SceneEngine.pose(MW.Composer.doc.layers.find(l=>l.type==='角色'),MW.Composer.head).x") - 700) <= 2
    assert page.locator('.cm-state').get_attribute('data-state') == 'dirty'
    print('PASS 1/3/5/15/18 舞台即时预览、拖动/滚轮/单撤销、快捷属性校验、脏状态与视觉信息', flush=True)


def test_incremental_keyboard_filter(page):
    ev = page.evaluate
    fresh(page)
    open_rack(page)
    add_container(page, '角色')
    add_container(page, '角色')
    # 同一卡片节点在搜索/勾选/筛选后保持复用
    node = ev("()=>{const c=[...document.querySelectorAll('#cmRack .cr-card')].find(c=>c.querySelector('.cr-kind')?.textContent==='角色');c.__marker='keep';return c.dataset.container;}")
    search = page.locator('#crSearch')
    search.fill('角色'); page.wait_for_timeout(160)
    assert ev("(id)=>{const c=document.querySelector(`#cmRack .cr-card[data-container=\"${id}\"]`);return !!c&&c.__marker==='keep';}", node), '筛选不应重建卡片节点'
    assert ev("()=>document.activeElement&&document.activeElement.id") == 'crSearch', '输入时搜索框不能丢焦点'
    # Esc 清空筛选（输入框内）
    search.press('Escape'); page.wait_for_timeout(160)
    assert search.input_value() == '' and page.locator('#cmRack .cr-card').count() >= 2
    # '/' 聚焦搜索
    card(page, '角色').locator('.cr-card-main').click(); page.wait_for_timeout(120)
    page.keyboard.press('/'); page.wait_for_timeout(80)
    assert ev("()=>document.activeElement.id") == 'crSearch'
    page.keyboard.press('Escape'); page.wait_for_timeout(100)
    # 方向键移动焦点，aria-live 数量存在
    first_id = ev("()=>+document.querySelector('#cmRack .cr-card.selected').dataset.container")
    page.locator('#crGrid .cr-card-main').first.focus()
    page.keyboard.press('ArrowRight'); page.wait_for_timeout(120)
    second_id = ev("()=>+document.querySelector('#cmRack .cr-card.selected').dataset.container")
    assert first_id != second_id, (first_id, second_id)
    assert page.locator('[aria-live="polite"]').count() >= 1
    # Space 上场/候场，Ctrl+Z 撤销
    sel_id = ev("()=>+document.querySelector('#cmRack .cr-card.selected').dataset.container")
    before_off = ev("(id)=>!!MW.Composer.doc.layers.find(l=>l.id===id).off", sel_id)
    page.keyboard.press('Space'); page.wait_for_timeout(180)
    after_off = ev("(id)=>!!MW.Composer.doc.layers.find(l=>l.id===id).off", sel_id)
    assert before_off != after_off, (before_off, after_off)
    page.keyboard.press('Control+z'); page.wait_for_timeout(180)
    assert ev("(id)=>!!MW.Composer.doc.layers.find(l=>l.id===id).off", sel_id) == before_off
    # 筛选/排序控件与收藏/最近使用
    card(page, '角色').locator('.cr-card-main').click(); page.wait_for_timeout(100)
    card(page, '角色').locator('.cr-fav').click(); page.wait_for_timeout(120)
    opts = ev("()=>[...document.querySelectorAll('#crExtraFilter option')].map(o=>o.value)")
    for want in ['缺失素材', '已锁定', '有特效', '系统容器', '最近使用', '已收藏']:
        assert want in opts, opts
    page.select_option('#crExtraFilter', '已收藏'); page.wait_for_timeout(150)
    assert page.locator('#cmRack .cr-card').count() == 1, '收藏筛选应只剩收藏卡片'
    assert '已收藏' in page.locator('#cmRack .cr-card').inner_text()
    assert ev("()=>JSON.parse(localStorage.getItem('mw.rack.ui.v2')||'{}').favorites.length") >= 1
    page.select_option('#crExtraFilter', '全部'); page.wait_for_timeout(120)
    # 排序可切换
    page.select_option('#crSort', 'name'); page.wait_for_timeout(120)
    assert ev("()=>JSON.parse(localStorage.getItem('mw.rack.ui.v2')||'{}').sort") == 'name'
    page.select_option('#crSort', 'default')
    # 卡片信息 chips：关键帧/上场/类型
    txt = card(page, '角色').inner_text()
    assert '关键帧' in txt and ('上场' in txt or '候场' in txt), txt
    print('PASS 2/3/4/7/8/9/13 增量节点与焦点、键盘导航与 aria-live、筛选/收藏/最近、术语文案', flush=True)


def test_batch_drag_missing_templates(page):
    ev = page.evaluate
    fresh(page)
    open_rack(page)
    add_container(page, '角色')
    add_container(page, '角色')
    # 多选两个角色
    cards = page.locator('#cmRack .cr-card').filter(has=page.locator('.cr-kind', has_text='角色'))
    cards.nth(0).locator('.cr-card-main').click()
    cards.nth(1).locator('.cr-card-main').click(modifiers=['Control'])
    page.wait_for_timeout(150)
    assert '已选 2 项' in page.locator('#crSelCount').inner_text()
    page.locator('[data-cm="rackBatchLock"]').click(); page.wait_for_timeout(150)
    assert ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色').every(l=>l.lock)")
    page.locator('[data-cm="rackBatchUnlock"]').click(); page.wait_for_timeout(150)
    assert ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色').every(l=>!l.lock)")
    page.locator('[data-cm="rackBatchOn"]').click(); page.wait_for_timeout(150)
    assert ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色').every(l=>!l.off)")
    page.locator('[data-cm="rackBatchOff"]').click(); page.wait_for_timeout(180)
    assert ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色').every(l=>l.off)")
    ev("()=>MW.Composer.undo()"); page.wait_for_timeout(150)
    assert ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色').every(l=>!l.off)"), '批量操作应合为一个撤销点'
    # 批量复制 + 撤销
    before = ev("()=>MW.Composer.doc.layers.length")
    page.locator('[data-cm="rackBatchCopy"]').click(); page.wait_for_timeout(160)
    assert ev("()=>MW.Composer.doc.layers.length") == before + 2
    ev("()=>MW.Composer.undo()"); page.wait_for_timeout(150)
    assert ev("()=>MW.Composer.doc.layers.length") == before
    # 拖拽排序：把第一张角色拖到第二张角色后面
    ids = ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色').map(l=>l.id)")
    assert len(ids) == 2
    ev("""([a,b])=>{
      const h=document.querySelector(`[data-container="${a}"] .cr-drag`),t=document.querySelector(`[data-container="${b}"]`);
      const dt=new DataTransfer();
      h.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
      t.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));
      t.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
      h.dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:dt}));
    }""", ids)
    page.wait_for_timeout(220)
    assert ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色').map(l=>l.id)") == [ids[1], ids[0]], '卡片拖拽应调整图层顺序'
    ev("()=>MW.Composer.undo()"); page.wait_for_timeout(150)
    # 素材箱拖入替换（模拟素材库拖拽 MIME）
    stub_confirm(page, False)
    second = ids[0]
    ev("""(id)=>{
      const t=document.querySelector(`[data-container="${id}"]`);const dt=new DataTransfer();
      dt.setData('application/x-mw-asset',JSON.stringify({kind:'cast',name:'崔允',subtype:'default',animation:'cui-cold'}));
      t.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));
      t.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
    }""", second)
    page.wait_for_timeout(280)
    assert ev("(id)=>MW.Composer.doc.layers.find(l=>l.id===id).src", second) == 'cui-cold', '素材箱拖入应替换载体'
    # 共享引用替换：两个角色改为同源后，select 触发确认；取消=只改当前
    page.locator('#cmRack .cr-card').filter(has=page.locator('.cr-kind', has_text='角色')).nth(1).locator('.cr-card-main').click()
    page.wait_for_timeout(160)
    ev("""()=>{const ls=MW.Composer.doc.layers.filter(l=>l.type==='角色');ls[0].src='liu-normal';ls[1].src='liu-normal';return MW.Composer.run('page:rack');}""")
    page.wait_for_timeout(220)
    stub_confirm(page, False)
    page.locator('#crGrid .cr-card').filter(has=page.locator('.cr-kind', has_text='角色')).first.locator('.cr-card-main').click()
    page.wait_for_timeout(120)
    src_select = page.locator('#crSource')
    src_select.select_option('cui-cold'); page.wait_for_timeout(260)
    assert ev("()=>window.__confirmCalls") >= 1, '共享引用替换应询问只换当前/全部'
    cur_src = ev("()=>MW.SceneEngine.pose && MW.Composer.doc.layers.filter(l=>l.type==='角色')[0].src")
    assert cur_src == 'cui-cold', cur_src
    assert ev("()=>MW.Composer.doc.layers.filter(l=>l.type==='角色')[1].src") == 'liu-normal', '取消确认只改当前，不变另一个'
    # 缺失素材提示 + 重新定位按钮
    ev("()=>{const l=MW.Composer.doc.layers.find(l=>l.type==='角色');l.src='missing-asset-xyz.png';return MW.Composer.run('page:rack');}")
    page.wait_for_timeout(260)
    card(page, '角色').locator('.cr-card-main').click(); page.wait_for_timeout(100)
    assert page.locator('#cmRack .cr-card.missing').count() >= 1
    assert '素材缺失' in page.locator('#crMissingBanner').inner_text()
    assert page.locator('#crDetails .cr-missing-alert').count() == 1
    assert page.locator('[data-cm^="rackRelink:"]').count() >= 1
    page.select_option('#crExtraFilter', '缺失素材'); page.wait_for_timeout(140)
    assert page.locator('#cmRack .cr-card').count() >= 1
    page.select_option('#crExtraFilter', '全部'); page.wait_for_timeout(100)
    # 删除全部后空态 + 模板
    fresh(page)
    open_rack(page)
    stub_confirm(page, True)
    page.locator('#cmRack .cr-card-main').first.click(); page.wait_for_timeout(80)
    page.locator('#crDetails [data-cm="rackDelete"]').click(); page.wait_for_timeout(250)
    assert page.locator('#cmRack .cr-empty').count() == 1
    assert '三步开始' in page.locator('#cmRack .cr-empty').inner_text()
    assert page.locator('#cmRack .cr-steps li').count() == 3
    assert page.locator('[data-cm="rackTpl:dialog"]').count() == 1
    page.locator('[data-cm="rackTpl:dialog"]').click(); page.wait_for_timeout(260)
    types = ev("()=>MW.Composer.doc.layers.filter(MW.Containers.isSlot).map(l=>l.type)")
    assert '场景' in types and '角色' in types and '文字' in types, types
    assert page.locator('#cmRack .cr-card').count() >= 3
    ev("()=>MW.Composer.undo()"); page.wait_for_timeout(220)
    assert ev("()=>MW.Composer.doc.layers.filter(MW.Containers.isSlot).length") == 0, '模板应记为一个撤销点，撤销后回到空草稿'
    print('PASS 2/11/12/14 多选批量单撤销、拖拽排序/素材箱替换/共享引用询问、缺失素材联动、空态模板', flush=True)


def test_system_responsive_commands_ui(page):
    ev = page.evaluate
    fresh(page)
    open_rack(page)
    # 系统容器独立统计与属性标题
    page.locator('#cmRack .cr-side [data-cm="rackAdd:系统"]').click()
    page.wait_for_selector('#crGrid .cr-picker')
    page.locator('#crGrid .cr-picker-list button').filter(has_text='三人交替设置与预览').first.click()
    page.wait_for_selector('#crDetails [data-sys-line]')
    page.wait_for_timeout(180)
    sys_tot = page.locator('.cr-totals-sys').inner_text()
    assert '系统容器' in sys_tot and '已调整' in sys_tot and '不占时间轴' in sys_tot, sys_tot
    assert '系统容器属性' in page.locator('#crDetails .cr-prophead').inner_text()
    assert page.locator('[data-cm^="sysCopyLine:"]').count() == 1
    assert page.locator('#cmRack .cr-card .cr-chip.sys, #cmRack .cr-card .cr-chip.info').count() >= 1
    # 命令面板动态命令 + 快捷键
    cmds = ev("()=>MW.Commands.list().map(c=>c.id)")
    for want in ['stage.rack.open', 'stage.rack.density', 'stage.rack.clearFilters', 'avg.search', 'avg.dialogDesign']:
        assert want in cmds, (want, cmds)
    ev("()=>MW.GlobalSearch.open()")
    page.wait_for_selector('#gsInput')
    page.fill('#gsInput', '切换大图')
    page.wait_for_timeout(180)
    text = page.locator('#gsList').inner_text()
    assert '容器设置：切换大图/紧凑密度' in text and '演出台' in text, text
    before_density = page.locator('#cmRack').get_attribute('data-density')
    page.keyboard.press('Enter'); page.wait_for_timeout(320)
    assert page.locator('#cmRack').get_attribute('data-density') != before_density
    assert page.locator('#cmRack').get_attribute('data-density') == 'compact'
    # 紧凑密度持久化
    assert ev("()=>JSON.parse(localStorage.getItem('mw.rack.ui.v2')||'{}').density") == 'compact'
    # 快捷键表动态包含容器设置
    ev("()=>MW.Dialogs.openShortcuts && MW.Dialogs.openShortcuts()")
    page.wait_for_timeout(180)
    dlg_text = page.locator('#modalBox').inner_text()
    assert '容器设置' in dlg_text and '↑↓←→' in dlg_text, dlg_text[:400]
    ev("()=>MW.Dialogs.close()"); page.wait_for_timeout(120)
    # UIState 统一组件与校验
    ui = ev("""()=>{
      const wrap=document.createElement('div');wrap.innerHTML=MW.UIState.emptyHTML({title:'空态测试',text:'说明',actions:[{html:'<button>x</button>'}]})+MW.UIState.loadingHTML({text:'加载中'})+MW.UIState.errorHTML({title:'错误',message:'原因',hint:'下一步'})+MW.UIState.progressHTML({label:'进度',value:40,cancel:true});
      document.body.appendChild(wrap);
      const input=document.createElement('input');input.type='number';input.value='999';input.min='0';input.max='10';document.body.appendChild(input);
      const bad=MW.UIState.validate(input,{label:'数值',number:true,min:0,max:10});
      const out={empty:!!wrap.querySelector('.ui-empty'),loading:!!wrap.querySelector('.ui-loading'),error:!!wrap.querySelector('.ui-error'),progress:!!wrap.querySelector('.ui-progress'),bar:!!wrap.querySelector('[role=progressbar]'),cancel:!!wrap.querySelector('[data-ui-cancel]'),bad:bad.ok===false,invalid:input.getAttribute('aria-invalid'),tip:!!wrap.querySelector('.ui-field-error, .ui-state')};
      wrap.remove();input.remove();return out;
    }""")
    assert ui['empty'] and ui['loading'] and ui['error'] and ui['progress'] and ui['bar'] and ui['cancel'] and ui['bad'] and ui['invalid'] == 'true', ui
    # 1440x900 / 1100x720 布局与抽屉
    page.set_viewport_size({'width': 1440, 'height': 900}); page.wait_for_timeout(150)
    lay1 = ev("()=>{const r=document.querySelector('#cmRack').getBoundingClientRect(),d=document.querySelector('#crDetails').getBoundingClientRect(),m=document.querySelector('.cr-main').getBoundingClientRect();return {rw:r.width,rh:r.height,dw:d.width,dh:d.height,mw:m.width,side:getComputedStyle(document.querySelector('.cr-side')).display};}")
    assert lay1['rw'] > 900 and lay1['dw'] > 200 and lay1['side'] != 'none', lay1
    page.set_viewport_size({'width': 1100, 'height': 720}); page.wait_for_timeout(260)
    lay2 = ev("()=>{const r=document.querySelector('#cmRack').getBoundingClientRect(),d=document.querySelector('#crDetails').getBoundingClientRect(),m=document.querySelector('.cr-main').getBoundingClientRect(),s=document.querySelector('.cr-side');return {rw:r.width,rh:r.height,dtop:d.top,mbottom:m.bottom,side:getComputedStyle(s).display,dwidth:d.width};}")
    assert lay2['dtop'] >= lay2['mbottom'] - 2 and abs(lay2['dwidth'] - lay2['rw']) < 3, lay2
    assert lay2['side'] == 'none', '窄窗口默认隐藏左分类'
    page.locator('.cr-side-toggle').first.click(); page.wait_for_timeout(160)
    assert ev("()=>getComputedStyle(document.querySelector('.cr-side')).display") != 'none', '窄窗口分类栏可展开为抽屉'
    page.locator('.cr-side-close').click(); page.wait_for_timeout(160)
    page.evaluate("()=>document.querySelector('#cmRack').classList.remove('side-open')")
    page.set_viewport_size({'width': 1440, 'height': 900}); page.wait_for_timeout(180)
    print('PASS 6/10/16/17/19/20 系统容器独立统计、命令面板/快捷键、UIState、密度与 1440/1100 响应式、栏宽交互', flush=True)


def test_resize_and_perf_a11y(page):
    ev = page.evaluate
    fresh(page)
    open_rack(page)
    add_container(page, '角色')
    # 栏宽拖动并持久化
    h = page.locator('.cr-res-detail').bounding_box()
    assert h, '详情栏拖拽手柄应可见'
    before = ev("()=>getComputedStyle(document.querySelector('#cmRack')).getPropertyValue('--cr-detail-w').trim()")
    page.mouse.move(h['x'] + h['width'] / 2, h['y'] + 120)
    page.mouse.down(); page.mouse.move(h['x'] - 60, h['y'] + 120, steps=4); page.mouse.up()
    page.wait_for_timeout(160)
    after = ev("()=>getComputedStyle(document.querySelector('#cmRack')).getPropertyValue('--cr-detail-w').trim()")
    assert before != after, (before, after)
    widths = ev("()=>JSON.parse(localStorage.getItem('mw.rack.ui.v2')||'{}').widths")
    assert widths and widths.get('detail') != 328, widths
    # 分类栏折叠并持久化
    page.locator('.cr-side-toggle').first.click(); page.wait_for_timeout(140)
    assert 'side-collapsed' in page.locator('#cmRack').get_attribute('class')
    assert ev("()=>getComputedStyle(document.querySelector('.cr-side')).display") == 'none'
    page.locator('.cr-side-toggle').first.click(); page.wait_for_timeout(140)
    # 大工程容器列表：增量筛选耗时、懒缩略图、滚动/焦点保持
    ev("""()=>{
      const d=MW.Composer.doc;const base=d.layers.find(l=>l.type==='角色');
      for(let i=0;i<38;i++){const c=structuredClone(base);c.id=1000+i;c.uid='perf-'+i;c.name='压测角色 '+i;c.src=i%2?'liu-normal':'cui-cold';c.off=true;d.layers.push(c);}
      return MW.Composer.run('page:rack');
    }""")
    page.wait_for_function("()=>document.querySelectorAll('#cmRack .cr-card').length>=39")
    page.wait_for_timeout(180)
    lazy = ev("()=>({cards:document.querySelectorAll('#cmRack .cr-card').length,imgDataSrc:document.querySelectorAll('#cmRack .cr-card img[data-src]').length,imgLoaded:document.querySelectorAll('#cmRack .cr-card img[src]').length})")
    assert lazy['cards'] >= 39 and lazy['imgDataSrc'] + lazy['imgLoaded'] >= 1, lazy
    # 设置滚动位置并切换一个勾选，卡片节点/滚动位置保持
    ev("()=>{const g=document.querySelector('#crGrid');g.scrollTop=220;}")
    page.wait_for_timeout(100)
    scroll0 = ev("()=>document.querySelector('#crGrid').scrollTop")
    marker = ev("()=>{const g=document.querySelector('#crGrid');const c=[...g.querySelectorAll('.cr-card')].find(c=>c.getBoundingClientRect().top>g.getBoundingClientRect().top);c.__keep=1;return c.dataset.container;}")
    ev("(id)=>{document.querySelector(`[data-container=\"${id}\"] input[data-use]`).click();}", marker)
    page.wait_for_timeout(160)
    assert ev("(id)=>{const c=document.querySelector(`[data-container=\"${id}\"]`);return !!c&&c.__keep===1;}", marker), '切换上场不应重建卡片'
    now_scroll=ev("()=>document.querySelector('#crGrid').scrollTop")
    assert abs(now_scroll - scroll0) <= 2, f'更新卡片不应跳滚动条：{scroll0} -> {now_scroll}'
    # 搜索筛选耗时（20 条以上）
    ms = ev("""async()=>{
      const inp=document.querySelector('#crSearch');inp.focus();const t=performance.now();
      inp.value='压测角色 2';inp.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(r));const dt=performance.now()-t;
      return Math.round(dt*10)/10;
    }""")
    n_filtered = page.locator('#cmRack .cr-card').count()
    assert n_filtered >= 5 and n_filtered < 30, n_filtered
    ev("()=>{const i=document.querySelector('#crSearch');i.value='';i.dispatchEvent(new Event('input',{bubbles:true}));}")
    page.wait_for_timeout(120)
    # 无障碍基线：角色/aria-selected/按钮可访问名、焦点环
    a11y = ev("""()=>{
      const grid=document.querySelector('#crGrid');const cards=[...grid.querySelectorAll('.cr-card')];
      return {role:grid.getAttribute('role'),multi:grid.getAttribute('aria-multiselectable'),live:document.querySelectorAll('#cmRack [aria-live]').length,
        named:cards.every(c=>{const b=c.querySelector('.cr-card-main');return !!(b&&b.getAttribute('aria-label'));}),
        pressed:cards.every(c=>c.querySelector('.cr-card-main')?.hasAttribute('aria-pressed')),
        focusVisibleCSS:!![...document.styleSheets].some(s=>{try{return [...s.cssRules].some(r=>r.cssText&&r.cssText.includes('focus-visible'))}catch{return false}})};
    }""")
    assert a11y['role'] == 'list' and a11y['multi'] == 'true' and a11y['live'] >= 1 and a11y['named'] and a11y['pressed'] and a11y['focusVisibleCSS'], a11y
    print(f'METRIC 容器列表 {lazy["cards"]} 张卡片，筛选耗时 {ms} ms；滚动保持 {scroll0}px；拖拽栏宽 {before}→{after}', flush=True)
    # 静态：死样式清理 + 新组件只用主题 token
    for rel in ['frontend/skins/studio/parts/cutroom.css', 'frontend/skins/studio/parts/daybreak.css', 'frontend/skins/studio/components.css', 'frontend/skins/macos/components.css']:
        txt = (ROOT / rel).read_text(encoding='utf-8')
        assert '#avgWorkNav' not in txt, rel
    for rel in ['frontend/css/components/containers.css', 'frontend/css/components/ui-state.css']:
        txt = (ROOT / rel).read_text(encoding='utf-8')
        assert not re.search(r'#[0-9a-fA-F]{3,8}\b', txt), f'{rel} 不应写死色值'
        assert '!important' not in txt, f'{rel} 不应滥用 !important'
    print('PASS 10/19/20 栏宽/折叠持久化、大列表增量筛选与滚动/节点保持、懒缩略图、无障碍基线、主题 token 与死样式清理', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round31-', dir=TMP) as projects:
        proc, url = start_server(projects)
        results = []
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                page_errors = []
                page.on('pageerror', lambda e: page_errors.append(str(e)))
                page.set_default_timeout(15000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                idle(page)
                tests = [
                    ('test_preview_drag_props', lambda: test_preview_drag_props(page)),
                    ('test_incremental_keyboard_filter', lambda: test_incremental_keyboard_filter(page)),
                    ('test_batch_drag_missing_templates', lambda: test_batch_drag_missing_templates(page)),
                    ('test_system_responsive_commands_ui', lambda: test_system_responsive_commands_ui(page)),
                    ('test_resize_and_perf_a11y', lambda: test_resize_and_perf_a11y(page)),
                ]
                for name, fn in tests:
                    try:
                        fn(); results.append((name, None))
                    except Exception:
                        err = traceback.format_exc(); results.append((name, err))
                        print('FAIL', name, '\n' + err, flush=True)
                        try: page.screenshot(path=str(REPORT / f'round31-{name}.png'))
                        except Exception: pass
                        try:
                            page.set_viewport_size({'width': 1440, 'height': 900})
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.Dialogs.close();}catch{}try{MW.Perf.exit();}catch{}document.querySelector('#cmRack')?.classList.remove('side-open','side-collapsed');await MW.setMode('pro');}")
                        except Exception: pass
                browser.close()
        finally:
            proc.terminate()
            try: proc.wait(timeout=10)
            except Exception: proc.kill()
        failed = [n for n, e in results if e]
        (REPORT / 'round31.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results],
            ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror'); print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round31: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed: raise SystemExit(1)


if __name__ == '__main__':
    run()
