# -*- coding: utf-8 -*-
"""2026-12-18 第二轮编辑器回归：卡片/AVG 定位与共享样式、AVG 下方面板移除、
专业时间轴层级轨道与 zorder 排序联动、素材拖入时间轴（默认3秒）/左右裁剪与剧本同步、默认主题跟随系统。
隔离临时服务 / 临时工程 / 本机 Edge；用 MW_TEST_SERVER / MW_TEST_FRONTEND 指定当前版本。
"""
import os, socket, subprocess, tempfile, time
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


def start_server(projects):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    url = f'http://127.0.0.1:{port}/'
    for _ in range(120):
        try:
            urlopen(url, timeout=1).close()
            return proc, url
        except OSError:
            time.sleep(.1)
    proc.kill()
    raise RuntimeError('测试服务未就绪')


def idle(page):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=12000)
    page.wait_for_timeout(220)


def fresh(page, rgl=None, media=None, chars=None):
    page.evaluate("""async ({rgl,media,chars})=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      if(rgl!=null)d.rgl=rgl;
      if(media!=null)d.media=media;
      if(chars!=null)d.chars=chars;
      d.overrides.lines={};
      await MW.compileNow();
      MW.Timeline && MW.Timeline.render && MW.Timeline.render();
    }""", {'rgl': rgl, 'media': media, 'chars': chars})
    idle(page)


def full_tracks(page):
    btn = page.locator('#tlModeSeg button[data-tl="pro"]')
    if btn.count():
        btn.click()
    page.wait_for_function("()=>MW.S.ui.timelineMode==='pro'")
    page.wait_for_timeout(150)


def test_theme_auto(browser, url):
    for scheme in ('dark', 'light'):
        ctx = browser.new_context(color_scheme=scheme)
        page = ctx.new_page()
        page.goto(url + '?mode=pro', wait_until='domcontentloaded')
        page.wait_for_function('()=>window.MW && MW.Skin && MW.Skin.state')
        st = page.evaluate("()=>({pref:document.documentElement.getAttribute('data-theme-pref'),theme:document.documentElement.getAttribute('data-theme'),skin:MW.Skin.state(),stored:localStorage.getItem('mw.theme')})")
        assert st['pref'] == 'auto', st
        assert st['skin']['themePref'] == 'auto', st
        assert st['theme'] == scheme and st['skin']['theme'] == scheme, (scheme, st)
        assert st['stored'] is None, st
        ctx.close()
    print('PASS 默认主题颜色跟随系统（无保存偏好时按浅色/深色系统切换）', flush=True)


def test_cards_locate_avg(page):
    fresh(page, rgl='\n'.join([
        '[旁白,山崎]:多角色测试台词',
        '[柳在宽]:普通测试台词',
        '[xxx,xxx]:方括号原文',
    ]))
    page.evaluate("async()=>{await MW.setMode('avg');MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk')
    page.wait_for_timeout(200)
    avg = page.evaluate("""()=>{
      const card=document.querySelector('#avgBlocks .avg-blk[data-line="1"]');
      const title=card?.querySelector('.mw-card-title');
      const cs=card?getComputedStyle(card):null;
      const role=[...document.querySelectorAll('#avgInspector input,#avgInspector textarea')].some(el=>String(el.value||'').includes('旁白，山崎'));
      const studio=document.querySelector('#avgStudio');
      return {title:title?.textContent,kind:card?.querySelector('.kind')?.textContent,
        hasShared:card?.classList.contains('mw-card'),radius:cs?.borderTopLeftRadius,left:cs?.borderLeftWidth,
        bg:cs?.backgroundColor,role,hasTimeline:!!document.querySelector('#avgTimeline'),
        hasWording:/演出时间轴|自由轨道|提词本|台本轨道/.test(studio?.innerText||''),
        tree:!!document.querySelector('#avgTree')&&!!document.querySelector('#avgBlocks')&&!!document.querySelector('#avgInspector')};
    }""")
    assert avg['title'] == '旁白，山崎', avg
    assert avg['kind'] == '旁白', avg
    assert avg['hasShared'], avg
    assert avg['role'], avg
    assert not avg['hasTimeline'] and not avg['hasWording'], avg
    assert avg['tree'], avg
    assert avg['radius'] not in (None, '0px') and float(avg['left'].replace('px', '')) >= 2, avg

    # 专业模式：同一套共享卡片样式与标题；右键菜单有“定位剧本位置”
    page.evaluate("async()=>{MW.selectLine(3,{seek:false});await MW.setMode('pro');await MW.compileNow();}")
    page.wait_for_selector('#scriptList .srow[data-line="1"]')
    pro = page.evaluate("""()=>{
      const row=document.querySelector('#scriptList .srow[data-line="1"]');
      const title=row?.querySelector('.mw-card-title');
      const cs=row?getComputedStyle(row):null;
      const shared=!!(window.MW.ScriptCard&&MW.ScriptCard.model&&MW.ScriptCard.headerHTML);
      const row2=document.querySelector('#scriptList .srow[data-line="2"]');
      const cs2=row2?getComputedStyle(row2):null;
      return {title:title?.textContent,hasShared:row?.classList.contains('mw-card'),shared,
        radius:cs2?.borderTopLeftRadius,left:cs2?.borderLeftWidth,bg:cs2?.backgroundColor,
        row1:row?.getBoundingClientRect().height};
    }""")
    assert pro['title'] == '旁白，山崎', pro
    assert pro['hasShared'] and pro['shared'], pro
    assert pro['radius'] == avg['radius'] and pro['left'] == avg['left'], (avg, pro)
    # 右键定位（专业卡片）：直接落到专业模式自己的源码并高亮整句
    page.locator('#scriptList .srow[data-line="3"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    loc_item = page.locator('#ctxRoot .ctx-item').filter(has_text='定位剧本位置')
    assert loc_item.count() == 1, '专业卡片右键应有“定位剧本位置”'
    loc_item.click()
    page.wait_for_function("()=>MW.S.mode==='pro' && MW.S.selection.line===3 && MW.S.ui.dock==='code' && document.querySelector('#codeGutter .ln.locate')?.textContent==='3'", timeout=8000)
    idle(page)
    hit = page.evaluate("()=>({code:!document.querySelector('#codeView').hidden,band:!document.querySelector('#codeLocateBand').hidden,text:document.querySelector('#codeHighlight span.locate')?.textContent||''})")
    assert hit['code'] and hit['band'] and '方括号原文' in hit['text'], ('定位后应在源码里高亮这一句', hit)
    page.evaluate("()=>{MW.Editor.setMode('script');}")

    # AVG 卡片右键定位 -> 落到 AVG 自己的源码视图并高亮这一句（不再跳去专业模式）
    page.evaluate("async()=>{MW.selectLine(1,{seek:false});await MW.setMode('avg');MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk[data-line="2"]')
    page.wait_for_timeout(180)
    page.locator('#avgBlocks .avg-blk[data-line="2"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    avg_loc = page.locator('#ctxRoot .ctx-item').filter(has_text='定位剧本位置')
    assert avg_loc.count() == 1, 'AVG 卡片右键应有“定位剧本位置”'
    avg_loc.click()
    page.wait_for_function("()=>MW.S.mode==='avg' && MW.S.selection.line===2 && document.querySelectorAll('#avgBlocks .avg-blk-text.locate').length>0", timeout=8000)
    avg_hit = page.evaluate("()=>({view:MW.AVG.state.view,lines:[...document.querySelectorAll('#avgBlocks .avg-blk-text.locate')].map(x=>+x.dataset.line)})")
    assert avg_hit == {'view': 'text', 'lines': [2]}, ('AVG 定位后应落到 AVG 源码并高亮这一句', avg_hit)
    print('PASS 共享卡片样式/多角色名“旁白，山崎”/卡片右键定位到各自的源码/AVG 下方面板已移除', flush=True)


def test_timeline_hierarchy_and_order(page):
    rgl = '\n'.join([
        '<background>:bg_street',
        '<animation>:liu',
        '<animation>:cui',
        '<bubble>:bubble_left("","")',
        '<BGM>:音乐_雪夜',
        '[柳在宽.default]:第一句{音效_门}',
        '[柳在宽.default]:第二句',
    ])
    fresh(page, rgl=rgl)
    page.evaluate("async()=>{await MW.setMode('pro');await MW.compileNow();}")
    idle(page)
    page.wait_for_selector('#tlLanes .tl-root-lane')
    h = page.evaluate("""()=>{
      const labels=[...document.querySelectorAll('#tlGutter .lane-label')].map(x=>x.textContent.trim());
      const root=document.querySelector('#tlGutter .lane-root-label');
      const groups=[...document.querySelectorAll('#tlGutter .lane-label[data-group-toggle]')].map(x=>({g:x.dataset.groupToggle,txt:x.textContent.trim(),ex:x.getAttribute('aria-expanded')}));
      const bg=document.querySelector('#tlLanes .tl-lane[data-lane="bg"]');
      return {mode:MW.S.mode,tlmode:MW.S.ui.timelineMode,root:root?.textContent.trim(),labels,groups,bgHidden:bg?.hidden,bgVisible:!!(bg&&bg.getBoundingClientRect().height)};
    }""")
    for want in ('特殊层', '普通立绘层', '气泡', '常驻立绘层', '音效层', '音乐层'):
        assert any(want in x for x in h['labels']), (want, h['labels'])
    assert h['root'] and h['root'].startswith('剧本 · '), h
    assert h['tlmode'] == 'normal', h
    assert h['bgHidden'] and not h['bgVisible'], h
    # 点击普通轨道展开子轨
    page.locator('#tlGutter .lane-label[data-group-toggle="normal-sprite"]').click()
    page.wait_for_function("()=>document.querySelector('#tlGutter [data-group-toggle=\"normal-sprite\"]')?.getAttribute('aria-expanded')==='true'")
    assert page.locator('#tlLanes .tl-lane[data-lane="bg"]').is_visible(), '展开普通立绘层后应显示图片轨'
    # 全轨道展开全部
    full_tracks(page)
    vis = page.evaluate("""()=>{
      const ex=[...document.querySelectorAll('#tlGutter .lane-label[data-group-toggle]')].map(x=>x.getAttribute('aria-expanded'));
      const target=['video','event','adjust','bg','layer:AmS1','layer:Bb','layer:BbS1','sfx','music'];
      const present=target.filter(id=>document.querySelector('#tlLanes .tl-lane[data-lane="'+id+'"]'));
      const visible=present.filter(id=>{const el=document.querySelector('#tlLanes .tl-lane[data-lane="'+id+'"]');return el&&!el.hidden&&el.getBoundingClientRect().height>0;});
      return {ex,present,visible};
    }""")
    assert all(e == 'true' for e in vis['ex']), vis
    for key in ('video', 'event', 'adjust', 'bg', 'layer:AmS1', 'layer:Bb', 'layer:BbS1', 'sfx', 'music'):
        assert key in vis['present'] and key in vis['visible'], (key, vis)

    # 设置 zorder 调换顺序：常驻立绘/气泡组与槽位顺序同步
    order1 = page.evaluate("""()=>{
      const order=[...document.querySelectorAll('#tlGutter .lane-label[data-group-toggle]')].map(x=>x.dataset.groupToggle);
      const slots=[...document.querySelectorAll('#tlGutter .lane-label[data-layer-key^="AmS"]')].map(x=>x.dataset.layerKey);
      const top=(g)=>{const el=document.querySelector('#tlGutter [data-group-toggle="'+g+'"]');return el?el.offsetTop:null};
      return {order,slots,normal:top('normal-sprite'),persist:top('persistent-sprite'),bubble:top('bubble')};
    }""")
    assert order1['slots'] == ['AmS1', 'AmS2'], order1
    assert order1['persist'] < order1['bubble'], order1
    page.evaluate("""async()=>{
      MW.S.doc.config.zorder=['BG2','BG1','Bb','BbS','Am3','Am2','Am1','AmS2','AmS1'];
      await MW.compileNow();
    }""")
    idle(page)
    full_tracks(page)
    order2 = page.evaluate("""()=>{
      const order=[...document.querySelectorAll('#tlGutter .lane-label[data-group-toggle]')].map(x=>x.dataset.groupToggle);
      const slots=[...document.querySelectorAll('#tlGutter .lane-label[data-layer-key^="AmS"]')].map(x=>x.dataset.layerKey);
      const top=(g)=>{const el=document.querySelector('#tlGutter [data-group-toggle="'+g+'"]');return el?el.offsetTop:null};
      return {order,slots,normal:top('normal-sprite'),persist:top('persistent-sprite'),bubble:top('bubble')};
    }""")
    assert order2['slots'] == ['AmS2', 'AmS1'], order2
    assert order2['bubble'] < order2['persist'], order2
    print('PASS 专业时间轴层级轨道：分组展开/全轨道展开、设置 zorder 联动排序', flush=True)


def test_timeline_sync_trim_delete(page):
    rgl = '\n'.join(['[柳在宽.default]:第一句用来测试时间轴裁剪同步', '[柳在宽.default]:第二句测试', '[柳在宽.default]:第三句测试'])
    fresh(page, rgl=rgl)
    page.evaluate("async()=>{await MW.setMode('pro');MW.Timeline.setZoom(100);await MW.compileNow();}")
    idle(page)
    full_tracks(page)
    page.wait_for_selector('#tlLanes .tl-lane[data-lane="main"] .clip')
    # 右边缘裁剪（UI 拖动）
    clip = page.locator('#tlLanes .tl-lane[data-lane="main"] .clip[data-line="1"]').first
    clip.scroll_into_view_if_needed()
    clip.click()
    page.wait_for_timeout(120)
    handle = page.locator('#tlLanes .tl-lane[data-lane="main"] .clip[data-line="1"] .trim[data-trim="right"], #tlLanes .tl-lane[data-lane="main"] .clip[data-line="1"] .trim:not(.trim-l)').first
    if not handle.count():
        handle = clip.locator('.trim').last
    box = handle.bounding_box()
    assert box, '右侧裁剪把手应可见'
    before = page.evaluate('({rgl:MW.S.doc.rgl,ov:MW.getOv(1)})')
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 - 45, box['y'] + box['height'] / 2, steps=6)
    page.mouse.up()
    page.wait_for_timeout(350)
    idle(page)
    dialog_line = page.evaluate("()=>MW.lines().findIndex(l=>l.startsWith('['))+1")
    after = page.evaluate("""(line)=>{const r=document.querySelector('#scriptList .srow[data-line="'+line+'"]');
      return {rgl:MW.S.doc.rgl,ov:MW.getOv(line),card:r?.innerText||''};}""", dialog_line)
    assert after['rgl'] != before['rgl'] or after['ov'] != before['ov'], ('裁剪应写回剧本/覆盖层', before, after)
    assert '时长' in after['card'] or after['ov'].get('duration'), ('剧本卡片应显示裁剪后的时长', after)
    # Delete 删除选中片段并同步剧本
    lines_before = page.evaluate('MW.lines().slice()')
    page.evaluate("(line)=>MW.selectLine(line,{seek:false})", dialog_line)
    page.locator(f'#tlLanes .tl-lane[data-lane="main"] .clip[data-line="{dialog_line}"]').first.click()
    page.keyboard.press('Delete')
    page.wait_for_function("()=>!MW.lines().some(l=>l.includes('第一句用来测试时间轴裁剪同步'))", timeout=8000)
    idle(page)
    lines_after = page.evaluate('MW.lines()')
    assert len(lines_after) < len(lines_before) and not any('第一句用来测试时间轴裁剪同步' in l for l in lines_after), '删除应同步移除剧本行'
    print('PASS 时间轴裁剪/删除写回剧本并同步专业剧本卡片', flush=True)


def test_library_drop_and_edge_trim(page):
    rgl = chr(10).join(['<background>:bg_street', '[柳在宽.default]:拖入测试台词'])
    fresh(page, rgl=rgl)
    page.evaluate("async()=>{await MW.setMode('pro');MW.S.ui.libTab='scene';MW.Panels.renderLibrary();}")
    idle(page)
    full_tracks(page)
    page.wait_for_selector('#libBody .asset-card[data-act="bg"]')
    page.wait_for_selector('#tlLanes .tl-lane[data-lane="main"] .clip')
    # 选一个与当前背景不同的背景素材，用原生 HTML5 拖拽到时间轴末尾
    target = page.evaluate("""()=>{
      const cards=[...document.querySelectorAll('#libBody .asset-card[data-act="bg"]')];
      const card=cards[1]||cards[0];
      const lane=document.querySelector('#tlLanes .tl-lane[data-lane="main"]');
      const r=lane.getBoundingClientRect();
      const dt=new DataTransfer();
      const fire=(el,type,x,y)=>el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
      fire(card,'dragstart',card.getBoundingClientRect().left+5,card.getBoundingClientRect().top+5);
      const x=r.right-8, y=r.top+r.height/2;
      fire(lane,'dragenter',x,y); fire(lane,'dragover',x,y); fire(lane,'drop',x,y); fire(card,'dragend',x,y);
      return {name:card.dataset.name};
    }""")
    page.wait_for_timeout(600)
    idle(page)
    bg = page.evaluate("""(name)=>{const lines=MW.lines();const idx=lines.findIndex(l=>l==='<background>:'+name);
      return {lines,line:idx>=0?idx+1:0,ov:idx>=0?MW.getOv(idx+1):null,rgl:MW.S.doc.rgl};}""", target['name'])
    assert bg['line'] >= 1, ('应插入背景行', target, bg)
    assert bg['ov'] and bg['ov'].get('duration') == 90, ('拖入默认 3 秒=90 帧', bg)
    assert any('<at>:duration=90' in l or 'time=' in l for l in bg['lines']), bg

    # 拖入角色立绘：默认 3 秒（动画放置行 hold=90），写入剧本 + override
    page.evaluate("async()=>{MW.S.ui.libTab='cast';MW.Panels.renderLibrary();}")
    page.wait_for_selector('#libBody .cast-card[data-char]')
    cast = page.evaluate("""()=>{
      const card=document.querySelector('#libBody .cast-card[data-char]');
      const lane=document.querySelector('#tlLanes .tl-lane[data-lane="main"]');
      const r=lane.getBoundingClientRect();
      const dt=new DataTransfer();
      const fire=(el,type,x,y)=>el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
      fire(card,'dragstart',card.getBoundingClientRect().left+5,card.getBoundingClientRect().top+5);
      const x=r.right-8, y=r.top+r.height/2;
      fire(lane,'dragenter',x,y); fire(lane,'dragover',x,y); fire(lane,'drop',x,y); fire(card,'dragend',x,y);
      return {char:card.dataset.char};
    }""")
    page.wait_for_timeout(700)
    idle(page)
    cast_data = page.evaluate("""()=>{const lines=MW.lines();const idx=lines.findIndex(l=>l.startsWith('<animation>:'));
      return {lines,line:idx>=0?idx+1:0,ov:idx>=0?MW.getOv(idx+1):null,stmts:MW.S.tl.stmts.map(s=>({line:s.line,start:s.start,frames:s.frames}))};}""")
    assert cast_data['line'] >= 1, ('应插入立绘放置行', cast, cast_data)
    assert cast_data['ov'] and cast_data['ov'].get('duration') == 90, cast_data
    st = next((x for x in cast_data['stmts'] if x['line'] == cast_data['line']), None)
    assert st and st['frames'] == 90, ('立绘放置默认 90 帧', cast_data)
    assert page.evaluate("()=>!!document.querySelector('#tlLanes .tl-lane[data-lane^=\"layer:AmS\"]')"), '应出现常驻立绘轨'

    # 右边缘缩短（PR 式）
    clip_sel = f'#tlLanes .tl-lane[data-line]:has(.clip[data-line="{cast_data["line"]}"])'  # unused
    clip = page.locator(f'#tlLanes .clip[data-line="{cast_data["line"]}"]').first
    clip.scroll_into_view_if_needed()
    clip.click()
    page.wait_for_timeout(150)
    right = page.locator(f'#tlLanes .clip[data-line="{cast_data["line"]}"] .trim[data-trim="right"], #tlLanes .clip[data-line="{cast_data["line"]}"] .trim:not(.trim-l)').first
    if not right.count():
        right = clip.locator('.trim').last
    rb = right.bounding_box(); assert rb, '右侧把手应可见'
    page.mouse.move(rb['x'] + rb['width'] / 2, rb['y'] + rb['height'] / 2)
    page.mouse.down(); page.mouse.move(rb['x'] + rb['width'] / 2 - 40, rb['y'] + rb['height'] / 2, steps=6); page.mouse.up()
    page.wait_for_timeout(450); idle(page)
    after_r = page.evaluate("""(line)=>({lines:MW.lines(),ov:MW.getOv(line),card:document.querySelector('#scriptList .srow[data-line="'+line+'"]')?.innerText||''})""", cast_data['line'])
    assert after_r['ov'].get('duration') and after_r['ov']['duration'] < 90, ('右裁剪应缩短并写回 override', after_r)
    assert after_r['lines'] != cast_data['lines'], after_r
    assert '时长' in after_r['card'], ('剧本卡片应同步显示时长', after_r)

    # 左边缘缩短（PR 式）：改起点与时长，其它行起点不变
    new_line = cast_data['line'] if after_r['ov'] else cast_data['line']
    # 行号可能因 <at> 插入而变化，按动画行重新定位
    anim_line = page.evaluate("()=>MW.lines().findIndex(l=>l.startsWith('<animation>:'))+1")
    clip2 = page.locator(f'#tlLanes .clip[data-line="{anim_line}"]').first
    clip2.scroll_into_view_if_needed(); clip2.click(); page.wait_for_timeout(150)
    left = page.locator(f'#tlLanes .clip[data-line="{anim_line}"] .trim[data-trim="left"], #tlLanes .clip[data-line="{anim_line}"] .trim.trim-l').first
    if not left.count():
        left = clip2.locator('.trim').first
    lb = left.bounding_box(); assert lb, '左侧把手应可见'
    timeline_before = page.evaluate("()=>MW.S.tl.stmts.map(s=>({line:s.line,start:s.start,frames:s.frames}))")
    page.mouse.move(lb['x'] + lb['width'] / 2, lb['y'] + lb['height'] / 2)
    page.mouse.down(); page.mouse.move(lb['x'] + lb['width'] / 2 + 22, lb['y'] + lb['height'] / 2, steps=5); page.mouse.up()
    page.wait_for_timeout(450); idle(page)
    after_l = page.evaluate("""()=>{const lines=MW.lines();const idx=lines.findIndex(l=>l.startsWith('<animation>:'));
      return {lines,line:idx+1,ov:idx>=0?MW.getOv(idx+1):null,stmts:MW.S.tl.stmts.map(s=>({line:s.line,start:s.start,frames:s.frames}))};}""")
    assert after_l['lines'] != after_r['lines'], '左裁剪应修改剧本'
    assert after_l['ov'] and after_l['ov'].get('duration') and after_l['ov']['duration'] < after_r['ov']['duration'], after_l
    print('PASS 素材箱拖入时间轴默认3秒 + 左右边缘PR式裁剪并写回剧本/卡片', flush=True)

def test_library_drop_uses_line_position(page):
    """拖入背景/立绘/音效必须落在拖拽提示线对应的帧：0 帧不推进主线，句中音效写相对延迟。"""
    long_text = '很长' * 18
    rgl = '\n'.join(['<background>:bg_street', f'[柳在宽.default]:第一句{long_text}', f'[柳在宽.default]:第二句{long_text}', f'[柳在宽.default]:第三句{long_text}'])

    def prepare():
        fresh(page, rgl=rgl)
        page.evaluate("async()=>{for(let i=2;i<=4;i++)MW.S.doc.overrides.lines[String(i)]={duration:180};await MW.compileNow();MW.Timeline.setZoom(120);MW.Timeline.render();}")
        idle(page); full_tracks(page)

    def drop(sel, frame, tab, index=0):
        page.evaluate(f"async()=>{{MW.S.ui.libTab='{tab}';MW.Panels.renderLibrary();}}")
        idle(page)
        return page.evaluate("""({sel,frame,index})=>{
          const cards=[...document.querySelectorAll(sel)];
          const card=cards[index]||cards[0];
          if(!card) return {missing:sel};
          const lane=document.querySelector('#tlLanes .tl-lane[data-lane="main"]');
          const rect=document.querySelector('#tlContent').getBoundingClientRect();
          const ppf=120/30, x=rect.left+frame*ppf, y=lane.getBoundingClientRect().top+lane.getBoundingClientRect().height/2;
          const dt=new DataTransfer();
          const fire=(el,type)=>el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
          fire(card,'dragstart'); fire(lane,'dragenter'); fire(lane,'dragover');
          const hint=document.querySelector('.tl-drop-line');
          const hintLeft=hint&&!hint.hidden?hint.style.left:'';
          fire(lane,'drop'); fire(card,'dragend');
          return {name:card.dataset.name||card.dataset.char||'',hintLeft,frame};
        }""", {'sel': sel, 'frame': frame, 'index': index})

    # 1) 在 0 帧拖入背景：必须固定在 0 帧、不把后面三句台词整体往后拱 90 帧
    prepare()
    r = drop('#libBody .asset-card[data-act="bg"]', 0, 'scene', 1)
    assert 'missing' not in r and r['hintLeft'] in ('0px', '0'), r
    page.wait_for_timeout(650); idle(page)
    st = page.evaluate("()=>({stmts:MW.S.tl.stmts.map(s=>({line:s.line,start:s.start,frames:s.frames,advances:s.advances})),lines:MW.lines()})")
    dialog_lines = [i + 1 for i, l in enumerate(st['lines']) if l.startswith('[')]
    dlg = [s for s in st['stmts'] if s['line'] in dialog_lines]
    assert [s['start'] for s in dlg] == [0, 180, 360], ('0 帧拖入背景不应推进主线', st)
    assert any(s['frames'] == 90 and s['start'] == 0 and not s['advances'] for s in st['stmts']), st
    assert any(l.startswith('<at>:time=(0,90)') for l in st['lines']), st

    # 2) 在句中 250 帧拖入背景：落点就是 250 帧，不改变其它台词起点
    prepare()
    r = drop('#libBody .asset-card[data-act="bg"]', 250, 'scene', 1)
    assert 'missing' not in r and r['hintLeft'] == '1000px', r
    page.wait_for_timeout(650); idle(page)
    st = page.evaluate("()=>({stmts:MW.S.tl.stmts.map(s=>({line:s.line,start:s.start,frames:s.frames})),lines:MW.lines(),clips:[...document.querySelectorAll('#tlLanes .clip.bg')].map(e=>({left:e.style.left,label:e.textContent}))})")
    assert any(s['start'] == 250 and s['frames'] == 90 for s in st['stmts']), st
    dialog_lines = [i + 1 for i, l in enumerate(st['lines']) if l.startswith('[')]
    assert [s['start'] for s in st['stmts'] if s['line'] in dialog_lines] == [0, 180, 360], st
    assert st['lines'][4] == '<background>:' + r['name'], st
    assert any(c['left'] == '1000px' for c in st['clips']), st

    # 3) 在句中 250 帧拖入音效：挂到覆盖 250 帧的第三句，并写 {音效;70} 延迟；片段显示在 250 帧
    prepare()
    r = drop('#libBody .audio-item[data-act="sfx"]', 250, 'audio')
    assert 'missing' not in r and r['hintLeft'] == '1000px', r
    page.wait_for_timeout(650); idle(page)
    st = page.evaluate("()=>({lines:MW.lines(),stmts:MW.S.tl.stmts.map(s=>({line:s.line,start:s.start,frames:s.frames})),sfx:[...document.querySelectorAll('#tlLanes .clip.sfx')].map(e=>({left:e.style.left,label:e.textContent,line:e.dataset.line}))})")
    assert ('{' + r['name'] + ';70}') in st['lines'][2], ('音效应按 250-180=70 帧延迟挂到第三句', r, st)
    assert any(c['left'] == '1000px' and c['line'] == '3' and r['name'] in c['label'] for c in st['sfx']), st
    print('PASS 拖入素材按提示线落点：0帧背景不拱主线、句中背景/音效落在精确帧', flush=True)


def test_pro_library_collapse_and_grid(page):
    """专业素材库：分组可折叠（记忆状态）+ 场景/角色/声音使用双列网格。"""
    fresh(page, rgl='<background>:bg_street\n[柳在宽.default]:素材库折叠与网格测试台词。\n')
    page.evaluate("async()=>{await MW.setMode('pro');localStorage.removeItem('mw.libCollapsed');MW.S.ui.libTab='scene';MW.Panels.renderLibrary();}")
    idle(page)
    page.wait_for_selector('#libBody [data-lib-sec="scene-bg"] .asset-card[data-act="bg"]')
    cols = page.evaluate("()=>getComputedStyle(document.querySelector('#libBody .asset-grid')).gridTemplateColumns.split(' ').filter(Boolean).length")
    assert cols == 2, ('场景应为双列网格', cols)
    page.locator('#libBody [data-lib-toggle="scene-bg"]').click()
    assert page.locator('#libBody [data-lib-sec="scene-bg"] .lib-section-body').is_hidden()
    assert page.evaluate("()=>JSON.parse(localStorage.getItem('mw.libCollapsed')||'{}')['scene-bg']") == 1
    page.locator('#libBody [data-lib-toggle="scene-bg"]').click()
    assert page.locator('#libBody [data-lib-sec="scene-bg"] .lib-section-body').is_visible()
    # 音频素材：音频素材 → 背景音乐 / 音效 → 双列网格卡片
    page.evaluate("()=>{MW.S.ui.libTab='audio';MW.Panels.renderLibrary();}")
    page.wait_for_selector('#libBody [data-lib-sec="audio-bgm"] .audio-grid')
    assert page.locator('#libBody [data-lib-sec="audio-root"]').count() == 0, '音频素材不再有重复二级标题'
    assert page.locator('#libBody [data-lib-sec="audio-sfx"]').count() == 1
    assert page.locator('#libBody [data-lib-sec="audio-bgm"] .audio-item[data-act="bgm"]').count() >= 1
    assert page.locator('#libBody [data-lib-sec="audio-sfx"] .audio-item[data-act="sfx"]').count() >= 1
    acols = page.evaluate("()=>getComputedStyle(document.querySelector('#libBody .audio-grid')).gridTemplateColumns.split(' ').filter(Boolean).length")
    assert acols == 2, ('声音应为双列网格', acols)
    page.locator('#libBody [data-lib-toggle="audio-sfx"]').click()
    assert page.locator('#libBody [data-lib-sec="audio-sfx"] .lib-section-body').is_hidden()
    page.locator('#libBody [data-lib-toggle="audio-sfx"]').click()
    assert page.locator('#libBody [data-lib-sec="audio-sfx"] .lib-section-body').is_visible()
    # 角色总立绘：折叠长条列表 + 展开后的头像网格
    page.evaluate("()=>{MW.S.ui.libTab='cast';MW.Panels.renderLibrary();}")
    page.wait_for_selector('#libBody .cast-card[data-char]')
    assert page.locator('#libBody .cast-card.cast-tree').count() >= 1, '角色立绘应为树状长条列表'
    assert '快速插入' not in page.locator('#libBody').inner_text(), '快速插入模块应已移除'
    assert page.locator('#libBody [data-act="insert-dialog"]').count() == 0
    card = page.locator('#libBody .cast-card.cast-tree').first
    assert card.locator('.cast-variants').is_hidden(), '角色差分默认折叠'
    card.locator('.cast-toggle').click()
    page.wait_for_timeout(160)
    assert card.locator('.cast-variants').is_visible(), '展开后显示头像网格'
    ccols = page.evaluate("()=>{const g=document.querySelector('#libBody .cast-tree .cast-vars');return getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length;}")
    assert ccols >= 2, ('头像网格应多列排布', ccols)

    page.evaluate("()=>localStorage.removeItem('mw.libCollapsed')")
    print('PASS 专业素材库：分组折叠状态记忆 + 场景/角色/背景音乐/音效双列网格', flush=True)


def run():
    with tempfile.TemporaryDirectory(prefix='round8-', dir=TMP) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                test_theme_auto(browser, url)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(12000)
                # 已有用户场景。空白 profile 的 650 ms 首次引导不能在卡片右击时截走鼠标。
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_selector('#coordsBtn', timeout=30000)
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                test_cards_locate_avg(page)
                test_timeline_hierarchy_and_order(page)
                test_timeline_sync_trim_delete(page)
                test_library_drop_and_edge_trim(page)
                test_library_drop_uses_line_position(page)
                test_pro_library_collapse_and_grid(page)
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
