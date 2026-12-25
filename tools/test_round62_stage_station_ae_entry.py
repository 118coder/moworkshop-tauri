# -*- coding: utf-8 -*-
"""第六十二轮回归：AVG 站位以媒体库坐标为准 + 演出台 AE 时间尺/时钟/关键帧 + 默认首页与右键直达时间轴。

覆盖：
1. AVG 角色站位面板：显示媒体库基准（pos/scale/高度模式）；点远近×左右格后相对基准偏移/缩放，
   编译结果与面板「当前」完全一致；统一设置栏（远近层级 / 左右偏移 / 位置 X,Y / 缩放大小）
   显式微调与「恢复基准」。
2. 演出台时间轴 AE 视觉：刻度主/次分层且标签不重叠；时钟为双段等宽数字 + 格式切换；
   关键帧为菱形（缓动无箭头裁切）、可点击跳转、空心/实心切帧切换；属性行秒表+三角导航。
3. 默认入口：普通点击演出台回到首页（容器与模板，不弹时间轴）；专业/AVG 剧本右键
   「进入演出台编辑」才直接落到时间轴编辑页并关联对应 <compose> 行。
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
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=15000)
    page.wait_for_timeout(ms)


def fresh(page):
    page.evaluate("""async ()=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      MW.S.doc.overrides.lines={};
      delete document.body.dataset.home;
      await MW.compileNow();
    }""")
    idle(page)


def station_values(page):
    return page.evaluate("""()=>{
      const sec=document.querySelector('#avgInspector .pos-sec')||document.querySelector('.pos-sec'); if(!sec)return null;
      const val=k=>{const el=sec.querySelector(`[data-pos-tune="${k}"]`);return el?el.value:null;};
      const num=k=>Number(val(k));
      const sp=MW.S.tl.segments.find(s=>s.line===8)?.scene?.sprites?.find(x=>x.name==='柳在宽');
      return {
        base: sec.querySelector('.pos-base')?.innerText.replace(/\\s+/g,' ').trim(),
        summary: sec.querySelector('.pos-summary')?.textContent,
        dist: val('dist'), dx: num('dx'), zoom: num('zoom'), x: num('x'), y: num('y'),
        now: sec.querySelector('[data-pos-now]')?.textContent.replace(/\\s+/g,' ').trim(),
        resetDisabled: sec.querySelector('[data-pos-reset]')?.disabled,
        sprite: sp?{x:Math.round(sp.x*100)/100,y:Math.round(sp.y*100)/100,scale:Math.round(sp.scale*10000)/10000,fit:sp.fit}:null,
      };
    }""")


def test_avg_station_media_baseline(page):
    fresh(page)
    page.evaluate("async()=>{await MW.setMode('avg');}")
    page.wait_for_function("()=>MW.S.mode==='avg' && !!document.querySelector('#avgBlocks [data-blk]') && MW.S.ready")
    page.evaluate("async()=>{await MW.selectLine(8);}")
    page.wait_for_function("()=>document.querySelector('#avgInspector .pos-sec .pos-base')?.innerText.includes('柳在宽')", timeout=8000)
    page.wait_for_selector('#avgInspector .pos-sec [data-pos-tune="dist"]')
    v = station_values(page)
    assert v and '438' in v['base'] and '1080' in v['base'] and '100%' in v['base'], v
    assert v['dx'] == 0 and v['zoom'] == 100 and v['x'] == 438 and v['y'] == 1080, v
    assert v['resetDisabled'] is True, v
    assert abs(v['sprite']['x'] - 438) < 0.5 and abs(v['sprite']['scale'] - 1.01) < 0.002, v

    # 点「近 · 中右」：以媒体基准 438 为原点 +96、缩放 ×1.18；高度模式放大自动护头
    page.locator('#avgInspector .pos-cell[data-pos-dist="near"][data-pos-key="cright"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('# mw-pos:8') && l.includes('dist=near') && l.includes('pos=cright'))")
    idle(page)
    page.wait_for_function("()=>document.querySelector('#avgInspector .pos-sec [data-pos-tune=\"dist\"]')?.value==='near'")
    v = station_values(page)
    assert abs(v['dx'] - 96) < 0.01 and v['zoom'] == 118 and abs(v['x'] - 534) < 0.01, v
    assert abs(v['y'] - (1010 * 1.18 + 24)) < 0.2, v
    assert abs(v['sprite']['x'] - 534) < 0.6, ('编译坐标应基于媒体基准', v)
    assert abs(v['sprite']['scale'] - 1.01 * 1.18) < 0.003, v
    assert abs(v['sprite']['y'] - (1010 * 1.18 + 24)) < 0.6, v
    assert v['sprite']['fit'] == 'height', v
    assert 'X 534' in v['now'] and 'Y 1215.8' in v['now'] and '缩放 118%' in v['now'], v
    assert v['resetDisabled'] is False, v

    # 统一设置：切「远」→ 相对媒体基准缩放 86%、上移 40；保留左右偏移
    page.locator('#avgInspector .pos-sec [data-pos-tune="dist"]').select_option('far')
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('# mw-pos:8') && l.includes('dist=far'))")
    idle(page)
    v = station_values(page)
    assert abs(v['x'] - 534) < 0.01 and abs(v['y'] - 1040) < 0.01 and v['zoom'] == 86, v
    assert abs(v['sprite']['x'] - 534) < 0.6 and abs(v['sprite']['y'] - 1040) < 0.6, v
    assert abs(v['sprite']['scale'] - 1.01 * 0.86) < 0.003, v

    # 直接改位置坐标与缩放 → 写入显式 dx/dy/scale，编译精确落到这些值
    for key, val in [('x', '600'), ('y', '1000'), ('zoom', '150')]:
        inp = page.locator(f'#avgInspector .pos-sec [data-pos-tune="{key}"]')
        inp.fill(val)
        inp.dispatch_event('change')
        idle(page)
    line = page.evaluate("()=>MW.lines().find(l=>l.includes('# mw-pos:8'))")
    assert 'dx=162' in line and 'dy=-80' in line and 'scale=1.5' in line, line
    v = station_values(page)
    assert abs(v['x'] - 600) < 0.01 and abs(v['y'] - 1000) < 0.01 and v['zoom'] == 150, v
    assert abs(v['sprite']['x'] - 600) < 0.6 and abs(v['sprite']['y'] - 1000) < 0.6, v
    assert abs(v['sprite']['scale'] - 1.01 * 1.5) < 0.004, v

    # 恢复基准：清除注释、回到媒体库配置
    page.locator('#avgInspector .pos-sec [data-pos-reset]').click()
    page.wait_for_function("()=>!MW.lines().some(l=>l.includes('# mw-pos:8'))")
    idle(page)
    page.wait_for_function("()=>document.querySelector('#avgInspector .pos-sec [data-pos-tune=\"zoom\"]')?.value==='100'")
    v = station_values(page)
    assert abs(v['sprite']['x'] - 438) < 0.6 and abs(v['sprite']['y'] - 1080) < 0.6 and abs(v['sprite']['scale'] - 1.01) < 0.003, v
    print('PASS AVG 站位以媒体库坐标为基准：远近×左右相对偏移 + 坐标/缩放统一设置 + 恢复基准', flush=True)


def open_battle_edit(page):
    page.evaluate("""async ()=>{
      await MW.replaceProject(()=>MW.api.sample());
      delete document.body.dataset.home;
      await MW.compileNow();
      await MW.setMode('stage');
      await MW.Composer.enter();
      await MW.Composer.run('battle');
      await MW.Composer.run('page:edit');
    }""")
    idle(page)
    page.wait_for_selector('#cmTracks .cm-ruler')


def test_timeline_ae_clock_ruler_keyframes(page):
    open_battle_edit(page)
    # 时钟：AE 式等宽双段（当前 / 总时长），格式切换仍保留秒/时间码/帧号
    page.wait_for_selector('#cmClock .cm-clock-cur')
    clock = page.evaluate("""()=>{
      const c=document.querySelector('#cmClock'),cur=c.querySelector('.cm-clock-cur'),tot=c.querySelector('.cm-clock-total'),cs=getComputedStyle(c),curs=getComputedStyle(cur),tots=getComputedStyle(tot);
      const probe=document.createElement('span');probe.style.color='var(--cm-kf-blue)';document.body.appendChild(probe);const kf=getComputedStyle(probe).color;probe.remove();
      return {txt:c.textContent,cur:cur.textContent,tot:tot.textContent,ff:cs.fontFamily,fn:cs.fontVariantNumeric,bg:cs.backgroundColor,curColor:curs.color,kf,totColor:tots.color,curSize:curs.fontSize,totSize:tots.fontSize};
    }""")
    assert clock['cur'].endswith('s') and '/' in clock['tot'] and '5.00s' in clock['tot'], clock
    assert clock['curColor'] == clock['kf'] and clock['curColor'] != clock['totColor'], clock
    assert 'tabular-nums' in clock['fn'] and clock['bg'] != 'rgba(0, 0, 0, 0)', clock
    assert float(clock['curSize'][:-2]) > float(clock['totSize'][:-2]), clock
    page.locator('#cmTimeFmtBtn').click()
    page.wait_for_function("()=>document.querySelector('#cmClock .cm-clock-cur')?.textContent.includes(':')")
    assert ':' in page.locator('#cmClock').text_content()
    page.locator('#cmTimeFmtBtn').click()
    page.wait_for_function("()=>document.querySelector('#cmClock')?.textContent.includes('f')")
    page.locator('#cmTimeFmtBtn').click()

    # 时间尺：主/次刻度分层 + 标签不重叠 + 不压住工作区/标记轨
    ruler = page.evaluate("""()=>{
      const root=document.querySelector('.cm-ruler-ticks');
      const labels=[...root.querySelectorAll('.cm-tick-label')].map(e=>({t:e.textContent,r:e.getBoundingClientRect()}));
      labels.sort((a,b)=>a.r.left-b.r.left);
      const overlaps=[];for(let i=1;i<labels.length;i++){if(labels[i].r.left < labels[i-1].r.right-0.5)overlaps.push([labels[i-1].t,labels[i].t]);}
      const major=root.querySelector('.cm-major-tick'),minor=root.querySelector('.cm-minor-tick');
      const wa=document.querySelector('.cm-ruler-wa')?.getBoundingClientRect(),tk=root.getBoundingClientRect(),mk=document.querySelector('.sw-beat-label')?.getBoundingClientRect();
      return {labels:labels.length,majors:root.querySelectorAll('.cm-major-tick').length,minors:root.querySelectorAll('.cm-minor-tick').length,
        overlaps,majorH:major?major.getBoundingClientRect().height:0,minorH:minor?minor.getBoundingClientRect().height:0,
        gapOk:!mk||!wa||(wa.bottom<=tk.top+1&&mk.bottom<=tk.top+1)};
    }""")
    assert ruler['labels'] >= 3 and ruler['majors'] == ruler['labels'] and ruler['minors'] >= ruler['majors'], ruler
    assert not ruler['overlaps'], ruler['overlaps']
    assert ruler['majorH'] > ruler['minorH'] > 0, ruler
    assert ruler['gapOk'], ruler

    # 播放头改用关键帧蓝（与 AE 一致），不再是红色危险色
    needle = page.evaluate("""()=>{
      const n=document.querySelector('#cmNeedle');let p=document.createElement('span');p.style.color='var(--cm-kf-blue)';document.body.appendChild(p);const kf=getComputedStyle(p).color;p.remove();
      p=document.createElement('span');p.style.color='var(--danger)';document.body.appendChild(p);const dg=getComputedStyle(p).color;p.remove();
      const s=getComputedStyle(n),b=getComputedStyle(n,'::before');
      return {bg:s.backgroundColor,before:b.backgroundColor,kf,dg,width:parseFloat(s.width)};
    }""")
    assert needle['bg'] == needle['kf'] and needle['before'] == needle['kf'] and needle['bg'] != needle['dg'], needle

    # 关键帧：图层关键帧均为真菱形（缓动键不再用旧箭头裁切），可点回关键帧切实心/空心
    dots = page.evaluate("""()=>[...document.querySelectorAll('#cmTracks .cm-layer-row .cm-dot')].slice(0,8).map(d=>{const s=getComputedStyle(d);return {cls:d.className,clip:s.clipPath,tr:s.transform};})""")
    assert dots, '示例工程应有图层关键帧'
    assert all(d['clip'] == 'none' and 'matrix' in d['tr'] for d in dots), dots

    # 选中图层→展开变换属性→秒表/三角导航/空心到实心切换
    role_id = page.evaluate("""()=>{const l=MW.Composer.doc.layers.find(x=>x.type==='角色');return l?l.id:MW.Composer.doc.layers[0].id;}""")
    page.evaluate("(id)=>MW.Composer.run('select:'+id)", role_id)
    page.wait_for_selector(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-expand')
    page.locator(f'#cmTracks .cm-layer-row[data-row="{role_id}"] .cm-expand').click()
    row = page.locator(f'#cmTracks .cm-prop-row[data-prop-row="{role_id}:p:x"]')
    row.wait_for()
    nav = row.locator('.cm-prop-navs')
    assert 'is-animated' in (nav.get_attribute('class') or '')
    order = row.evaluate("""el=>[...el.querySelector('.cm-prop-navs').children].map(c=>c.className.baseVal!==undefined?c.className.baseVal:c.className)""")
    assert order[0].startswith('cm-stopwatch') and 'cm-kf-navs' in order[1], order
    kf_order = row.evaluate("""el=>[...el.querySelector('.cm-kf-navs').children].map(c=>c.getAttribute('data-cm')||'key')""")
    assert [x.split(':')[0] for x in kf_order] == ['propPrev', 'propKey', 'propNext'], kf_order
    uses = row.evaluate("""el=>[...el.querySelectorAll('.cm-kf-navs use')].map(u=>u.getAttribute('href'))""")
    assert uses[0].endswith('i-kf-prev') and uses[2].endswith('i-kf-next'), uses
    # 方向：上一关键帧朝左（从右上起笔到左侧尖端），下一关键帧朝右（从左上起笔到右侧尖端）
    dirs = page.evaluate("""()=>['i-kf-prev','i-kf-next'].map(id=>document.querySelector('#'+id+' path').getAttribute('d'))""")
    assert dirs[0].startswith('M9.4 1.5 2.4 6'), dirs
    assert dirs[1].startswith('M2.6 1.5 9.6 6'), dirs

    def goto(frame):
        page.evaluate("n=>{const inp=document.querySelector('#cmFrame');inp.value=String(n);inp.dispatchEvent(new Event('change',{bubbles:true}));}", frame)
        page.wait_for_timeout(140)

    # 跳到非关键帧 10：空心菱形（i-keyframe-hollow）且不是 .at
    goto(10)
    assert row.locator('.cm-prop-key').get_attribute('class') == 'cm-prop-key', row.locator('.cm-prop-key').get_attribute('class')
    assert row.locator('.cm-prop-key use').get_attribute('href').endswith('i-keyframe-hollow')
    # 跳到关键帧 32：实心菱形 + .at + 蓝色高亮
    goto(32)
    page.wait_for_function("(id)=>document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x'] .cm-prop-key`)?.classList.contains('at')", arg=role_id)
    assert row.locator('.cm-prop-key use').get_attribute('href').endswith('#i-keyframe')
    sw = row.locator('.cm-stopwatch')
    assert 'on' in (sw.get_attribute('class') or '')
    color = page.evaluate("""id=>{const sw=document.querySelector(`#cmTracks .cm-prop-row[data-prop-row='${id}:p:x'] .cm-stopwatch`);const p=document.createElement('span');p.style.color='var(--cm-kf-blue)';document.body.appendChild(p);const kf=getComputedStyle(p).color;p.remove();return {c:getComputedStyle(sw).color,kf,cls:sw.className};}""", role_id)
    assert color['c'] == color['kf'], color
    print('PASS 演出台时间轴：AE 刻度分层 + 等宽双段时钟 + 菱形关键帧/空心实心切换 + 秒表三角导航', flush=True)


def ensure_compose_line(page):
    """在 stage 里插入一条真实 <compose> 演出行，返回行号。"""
    page.evaluate("""async ()=>{
      await MW.setMode('stage');
      await MW.Composer.enter();
      await MW.Composer.run('apply');
    }""")
    page.wait_for_function("()=>MW.lines().some(l=>l.trim().startsWith('<compose>:'))", timeout=12000)
    idle(page)
    return page.evaluate("()=>MW.lines().findIndex(l=>l.trim().startsWith('<compose>:'))+1")


def test_default_home_and_rightclick_stage_edit(page):
    fresh(page)
    cl = ensure_compose_line(page)

    # 1) AVG 右键「进入演出台编辑」：直接进时间轴并关联该 <compose> 行
    page.evaluate("async line=>{MW.Composer.exit();await MW.setMode('avg');await MW.selectLine(line,{seek:false});}", cl)
    page.wait_for_selector(f'#avgBlocks [data-line="{cl}"]')
    page.evaluate("""line=>{const el=document.querySelector(`#avgBlocks [data-line="${line}"]`);el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:520,clientY:380}));}""", cl)
    page.wait_for_selector('#ctxRoot .ctx-menu')
    items = page.locator('#ctxRoot .ctx-item').all_text_contents()
    assert any('进入演出台编辑' in x for x in items), items
    page.locator('#ctxRoot .ctx-item').filter(has_text='进入演出台编辑').first.click()
    page.wait_for_function("()=>MW.Composer.active && document.body.dataset.cmPage==='edit' && !!document.querySelector('#cmTracks')", timeout=12000)
    st = page.evaluate("()=>({mode:MW.S.mode,page:document.body.dataset.cmPage,linked:MW.Composer.linkedLine,tracks:!!document.querySelector('#cmTracks')?.getClientRects().length,err:MW.S.ui.compileError})")
    assert st['mode'] == 'stage' and st['page'] == 'edit' and st['linked'] == cl and st['tracks'] and not st['err'], st

    # 2) 退出再普通切换回演出台 → 必须落在首页（不恢复上次时间轴页）
    page.evaluate("async()=>{await MW.setMode('avg');}")
    page.wait_for_function("()=>!MW.Composer.active")
    page.locator('#modeSwitch button[data-mode="stage"]').click()
    page.wait_for_function("()=>MW.Composer.active && !!document.querySelector('#cmRack')", timeout=12000)
    page.wait_for_timeout(300)
    home = page.evaluate("()=>({page:document.body.dataset.cmPage,rack:!!document.querySelector('#cmRack')?.getClientRects().length,tracks:!!document.querySelector('#cmTracks')?.getClientRects().length,homeTab:document.querySelector('#cmTabsBar .cm-comp-tab.active')?.textContent})")
    assert home['page'] == 'rack' and home['rack'] and not home['tracks'], home
    assert '首页' in (home['homeTab'] or ''), home

    # 3) 专业模式右键「进入演出台编辑」：同样直接进时间轴并关联该行
    page.evaluate("async line=>{await MW.setMode('pro');await MW.selectLine(line,{seek:false});}", cl)
    page.wait_for_selector(f'#scriptList .srow[data-line="{cl}"]')
    page.evaluate("""line=>{const el=document.querySelector(`#scriptList .srow[data-line="${line}"]`);el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:300}));}""", cl)
    page.wait_for_selector('#ctxRoot .ctx-menu')
    items = page.locator('#ctxRoot .ctx-item').all_text_contents()
    assert any('进入演出台编辑' in x for x in items), items
    page.locator('#ctxRoot .ctx-item').filter(has_text='进入演出台编辑').first.click()
    page.wait_for_function("()=>MW.Composer.active && document.body.dataset.cmPage==='edit' && !!document.querySelector('#cmTracks')", timeout=12000)
    st = page.evaluate("()=>({page:document.body.dataset.cmPage,linked:MW.Composer.linkedLine,tracks:!!document.querySelector('#cmTracks')?.getClientRects().length})")
    assert st['page'] == 'edit' and st['linked'] == cl and st['tracks'], st

    # 4) 再次退出→普通点击演出台 tab 仍回首页
    page.locator('#modeSwitch button[data-mode="pro"]').click()
    page.wait_for_function("()=>!MW.Composer.active && MW.S.mode==='pro'")
    page.locator('#modeSwitch button[data-mode="stage"]').click()
    page.wait_for_function("()=>MW.Composer.active && document.body.dataset.cmPage==='rack' && !!document.querySelector('#cmRack')", timeout=12000)
    assert page.evaluate("()=>!document.querySelector('#cmTracks')?.getClientRects().length")
    print('PASS 演出台普通打开=首页；专业/AVG 右键「进入演出台编辑」才直达时间轴并关联 <compose> 行', flush=True)


def main():
    tmp = ROOT / '.build-tmp'
    tmp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round62-', dir=tmp) as projects:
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
                test_avg_station_media_baseline(page)
                test_timeline_ae_clock_ruler_keyframes(page)
                test_default_home_and_rightclick_stage_edit(page)
                page.close()
                browser.close()
                assert not errors, errors
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except Exception:
                proc.kill()
    print('PASS 第六十二轮 AVG 站位基准 + 演出台 AE 时钟刻度关键帧 + 首页与右键直达时间轴', flush=True)


if __name__ == '__main__':
    main()
