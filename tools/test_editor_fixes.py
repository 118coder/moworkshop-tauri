# -*- coding: utf-8 -*-
"""本轮编辑器修复回归（隔离临时服务 / 临时工程 / 本机 Edge）。

覆盖：AVG 方括号原文显示编辑、时长文案、源码标签、剧本列表；专业模式剧本区 AVG 卡片样式；
素材箱选中不直接改稿 + 时间轴右键替换；时间轴选中定位稳定；Ctrl+K 裁切 / Delete 删除；
视频超级键（绿幕/自定义抠像 + 循环）与默认回声工坊主题；预览从不从头重播 BGM（按时间轴偏移、复用 <audio>）。
"""
import json, os, socket, subprocess, tempfile, time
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
                            creationflags=subprocess.CREATE_NO_WINDOW)
    url = f'http://127.0.0.1:{port}/?mode=pro'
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
    page.wait_for_timeout(200)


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
    }""", {'rgl': rgl, 'media': media, 'chars': chars})
    idle(page)


def full_tracks(page):
    """展开全轨道（层级普通轨道默认折叠分组）。"""
    btn = page.locator('#tlModeSeg button[data-tl="pro"]')
    if btn.count():
        btn.click()
    page.wait_for_function("()=>MW.S.ui.timelineMode==='pro'")
    page.wait_for_timeout(120)


def test_avg_and_labels(page):
    lines = [
        '[旁白]:他说[xxx,xxx]与[未知]要正常显示',
        '[xxx,xxx]:多人方括号',
        '[xxx,xxx]',
        "[柳在宽]:配音测试句{'@/voice.wav';*2}",
    ]
    fresh(page, rgl='\n'.join(lines))
    page.evaluate("async()=>{await MW.setMode('avg');MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk')
    # 标签：源码 / 剧本；卡片旁时长去差值只留配音
    info = page.evaluate("""()=>{
      const body=document.querySelector('#avgBlocks');
      const tree=document.querySelector('#avgTree');
      const textBtn=document.querySelector('#avgBlocks [data-view="text"]');
      const rawCard=[...body.querySelectorAll('.avg-blk')].find(el=>el.dataset.line==='3');
      const meter=[...body.querySelectorAll('.sw-meter')].map(el=>el.textContent);
      const stress=MW.AvgTools.stress(4,'配音测试句',MW.getLine(4));
      const nv=MW.AvgTools.stress(1,'他说[xxx,xxx]与[未知]要正常显示',MW.getLine(1));
      return {textLabel:textBtn?.textContent,treeHead:tree.querySelector('.avg-head b')?.textContent,
        treeText:tree.innerText, rawValue:rawCard?.querySelector('textarea')?.value,
        rawVisible:rawCard?.querySelector('textarea')?.getBoundingClientRect().height>0,
        meters:meter, stressMsg:stress.msg, noVoiceMsg:nv.msg};
    }""")
    assert info['textLabel'] == '源码', info
    assert info['treeHead'] == '剧本', info
    assert '章节' not in info['treeText'], info
    assert info['rawValue'] == '[xxx,xxx]' and info['rawVisible'], info
    assert all('差' not in m and '略赶' not in m for m in info['meters']), info['meters']
    assert info['stressMsg'] == '配音 2.0 秒', info
    assert '配音' not in info['noVoiceMsg'] and '差' not in info['noVoiceMsg'], info

    # 编辑方括号原文后，源剧本与卡片都保留原文
    edited = page.evaluate("""async()=>{
      const ta=document.querySelector('#avgBlocks textarea[data-edit-raw="3"]');
      ta.focus(); ta.value='[xxx,xxx] 编辑后的原文'; ta.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>setTimeout(r,380));
      ta.blur();
      await new Promise(r=>setTimeout(r,380));
      return {line:MW.getLine(3),value:document.querySelector('#avgBlocks textarea[data-edit-raw="3"]')?.value,
        text:document.querySelector('#avgBlocks').innerText};
    }""")
    assert edited['line'] == '[xxx,xxx] 编辑后的原文', edited
    assert edited['value'] == '[xxx,xxx] 编辑后的原文', edited
    assert '[xxx,xxx]' in edited['text'] or edited['value'] == '[xxx,xxx] 编辑后的原文', edited

    # 多剧本列表：显示各剧本，当前展开；普通模式选中剧本时才自动展开定位
    multi = page.evaluate("""async()=>{
      MW.S.episodes=['第一集','第二集'];
      MW.S.source={episode:'第一集',path:''};
      MW.S.ui.pendingScriptReveal='第一集';
      MW.AVG.enter();
      await new Promise(r=>setTimeout(r,180));
      const rows=[...document.querySelectorAll('#avgTree [data-script]')].map(el=>({name:el.dataset.script,expanded:el.getAttribute('aria-expanded'),text:el.innerText}));
      const frs=document.querySelectorAll('#avgTree .avg-fr').length;
      return {rows,frs};
    }""")
    assert [r['name'] for r in multi['rows']] == ['第一集', '第二集'], multi
    assert multi['rows'][0]['expanded'] == 'true' and multi['rows'][1]['expanded'] == 'false', multi
    assert multi['frs'] > 0, multi
    print('PASS AVG 方括号原文展示/编辑、剧本标签与列表、时长文案去差值、源码标签', flush=True)


def test_pro_cards_and_theme(page):
    page.evaluate("async()=>{await MW.setMode('pro');await MW.compileNow();}")
    page.wait_for_selector('#scriptList .srow')
    style = page.evaluate("""()=>{
      const row=document.querySelector('#scriptList .srow:not(.chapter)');
      const cs=row?getComputedStyle(row):null;
      return {skin:document.documentElement.getAttribute('data-skin'),
        defaultSkin:window.MOW_SKINS?.default,
        skinName:(MW.Skin.list().find(s=>s.id==='echo')||{}).name,
        radius:cs?.borderTopLeftRadius, borderLeft:cs?.borderLeftWidth,
        bg:cs?.backgroundColor, kind:!!row?.querySelector('.srow-kind'),
        line:!!row?.querySelector('.srow-line')};
    }""")
    assert style['skin'] == 'echo' and style['defaultSkin'] == 'echo', style
    assert style['skinName'] == '回声工坊主题', style
    assert style['radius'] not in (None, '0px') and float(style['borderLeft'].replace('px', '')) >= 2, style
    assert style['bg'] != 'rgba(0, 0, 0, 0)' and style['kind'] and style['line'], style
    print('PASS 专业模式剧本区 AVG 卡片样式 + 默认回声工坊主题', flush=True)


def test_library_replace(page):
    fresh(page, rgl='<background>:bg_street\n[柳在宽]:测试背景替换')
    page.evaluate("async()=>{await MW.setMode('pro');MW.S.ui.libTab='scene';MW.Panels.renderLibrary();}")
    full_tracks(page)
    page.wait_for_selector('#libBody .asset-card[data-act="bg"]')
    names = page.evaluate("[...document.querySelectorAll('#libBody .asset-card[data-act=\"bg\"]')].map(x=>x.dataset.name)")
    assert len(names) >= 2, names
    before = page.evaluate('MW.S.doc.rgl')
    # 单纯点选第一张背景卡：只选中，不修改剧本/时间轴
    page.locator('#libBody .asset-card[data-act="bg"]').first.click()
    page.wait_for_timeout(120)
    picked = page.evaluate("()=>({pick:MW.S.ui.libPick, rgl:MW.S.doc.rgl, selected:document.querySelector('#libBody .asset-card.selected')?.dataset.name})")
    assert picked['pick'] and picked['pick']['kind'] == 'bg' and picked['pick']['name'] == names[0], picked
    assert picked['rgl'] == before, '单纯选中素材箱项不得修改剧本/时间轴'
    assert picked['selected'] == names[0], picked
    # 换选第二张背景卡
    page.locator('#libBody .asset-card[data-act="bg"]').nth(1).click()
    page.wait_for_timeout(120)
    assert page.evaluate('MW.S.doc.rgl') == before
    # 时间轴背景片段右键 → 从素材箱中替换
    page.wait_for_selector('#tlLanes .tl-lane[data-lane="bg"] .clip', state='attached')
    clip = page.locator('#tlLanes .tl-lane[data-lane="bg"] .clip').first
    clip.scroll_into_view_if_needed()
    clip.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    item = page.locator('#ctxRoot .ctx-item').filter(has_text='从素材箱中替换')
    assert item.count() == 1 and item.is_enabled(), '背景片段应可按素材箱选中项替换'
    item.click()
    page.wait_for_timeout(220)
    after = page.evaluate('MW.getLine(1)')
    assert after == f'<background>:{names[1]}', (after, names)
    print('PASS 素材箱点选不直接改稿；时间轴右键“从素材箱中替换”生效', flush=True)


def test_timeline_selection_and_cut(page):
    lines = ['[柳在宽]:这是第一句需要裁切的测试台词内容'] + [f'[柳在宽]:测试台词第{i}句内容' for i in range(2, 26)]
    fresh(page, rgl='\n'.join(lines))
    page.evaluate("()=>{MW.Timeline.setZoom(100);}")
    page.wait_for_selector('#tlLanes .clip')
    # 选中可见片段：视口不跳动
    before = page.evaluate('document.querySelector("#tlScroll").scrollLeft')
    first = page.locator('#tlLanes .tl-lane[data-lane="main"] .clip').first
    first.scroll_into_view_if_needed()
    before = page.evaluate('document.querySelector("#tlScroll").scrollLeft')
    first.click()
    page.wait_for_timeout(200)
    after_click = page.evaluate('document.querySelector("#tlScroll").scrollLeft')
    assert abs(after_click - before) <= 2, ('点击已可见片段不应跳动视口', before, after_click)
    # 从其它入口选中较远项：能稳定定位到对应片段
    last_line = page.evaluate('MW.lines().length')
    page.evaluate('n=>MW.selectLine(n,{seek:true})', last_line)
    page.wait_for_timeout(200)
    loc = page.evaluate("""()=>{const s=document.querySelector('#tlScroll'),c=[...document.querySelectorAll('#tlLanes .clip[data-line]')].find(x=>Number(x.dataset.line)===MW.S.selection.line&&!x.hidden);
      if(!c)return null; const r=c.getBoundingClientRect(),sr=s.getBoundingClientRect(); return {left:parseFloat(c.style.left),right:parseFloat(c.style.left)+parseFloat(c.style.width),scroll:s.scrollLeft,view:s.clientWidth,visible:r.right>sr.left+2&&r.left<sr.right-2};}""")
    assert loc and loc['visible'], loc

    # Ctrl+K 在播放头裁切选中片段
    page.evaluate("()=>{MW.selectLine(1,{seek:false});MW.seekFrame(12,{select:false});MW.Timeline.setZoom(100);}")
    page.locator('#tlLanes .tl-lane[data-lane="main"] .clip[data-line="1"]').first.click()
    page.evaluate("()=>{MW.seekFrame(12,{select:false});}")
    page.keyboard.press('Control+K')
    page.wait_for_function("()=>MW.lines().length===26", timeout=8000)
    idle(page)
    split = page.evaluate("()=>{const a=MW.lines()[0],b=MW.lines()[1];return {a,b,ov1:MW.getOv(1),ov2:MW.getOv(2)};}")
    assert split['a'].startswith('[柳在宽]:') and split['b'].startswith('[柳在宽]:'), split
    body1, body2 = split['a'].split(':', 1)[1], split['b'].split(':', 1)[1]
    assert body1 and body2 and body1 + body2 == '这是第一句需要裁切的测试台词内容', split
    assert split['ov1'].get('duration') and split['ov2'].get('duration'), split
    # Delete 删除选中片段
    page.keyboard.press('Delete')
    page.wait_for_function('()=>MW.lines().length===25', timeout=8000)
    idle(page)
    assert page.evaluate('MW.lines()[0]') == split['b'], 'Delete 应删除选中片段'
    print('PASS 时间轴选中定位稳定；Ctrl+K 裁切、Delete 删除选中片段', flush=True)


def test_video_split(page):
    fresh(page, rgl='<video>:bg,@builtin/impact.webm,dur=40,loop=1\n[柳在宽]:视频裁切测试')
    full_tracks(page)
    page.evaluate("()=>{MW.Timeline.setZoom(100);}")
    page.wait_for_selector('#tlLanes .tl-lane[data-lane="video"] .clip', state='attached')
    clip = page.locator('#tlLanes .tl-lane[data-lane="video"] .clip').first
    clip.scroll_into_view_if_needed()
    clip.click()
    page.evaluate("()=>{MW.seekFrame(20,{select:false});}")
    page.keyboard.press('Control+K')
    page.wait_for_function('()=>MW.lines().length===4', timeout=8000)
    idle(page)
    data = page.evaluate("""()=>{const cues=(MW.S.tl.cues||[]).filter(c=>c.kind==='video').map(c=>({line:c.line,start:c.start,frames:c.frames,in:c.params&&c.params.in}));return {lines:MW.lines(),cues,ov:MW.getOv(3)};}""")
    assert data['lines'][1].startswith('<at>:20'), data
    assert data['lines'][2].startswith('<video>') and 'in=' in data['lines'][2], data
    cues = data['cues']
    assert len(cues) == 2 and cues[0]['start'] == 0 and cues[0]['frames'] == 20 and cues[1]['start'] == 20 and cues[1]['frames'] == 20, data
    assert data['ov'].get('duration') == 20, data
    print('PASS 背景视频 Ctrl+K 裁切：两段视频按裁切点衔接（第二段起点=20）', flush=True)


def test_superkey(page):
    rgl = '<video>:bg,@builtin/impact.webm,dur=20,key=green,tolerance=40,softness=10,spill=30,loop=0\n[柳在宽]:超级键测试'
    fresh(page, rgl=rgl)
    full_tracks(page)
    params = page.evaluate("()=>{const c=(MW.S.tl.cues||[]).find(c=>c.kind==='video');return c&&c.params;}")
    assert params and params.get('key') == 'green' and params.get('loop') == '0', params
    # 纯画布验证绿幕抠除 alpha
    px = page.evaluate("""()=>{
      const A=MW.Stage.compositeTools, img=document.createElement('canvas'); img.width=8; img.height=4;
      const g=img.getContext('2d'); g.fillStyle='#00b140'; g.fillRect(0,0,4,4); g.fillStyle='#e23a2e'; g.fillRect(4,0,4,4);
      const out=A.keyedVideo({el:img},img,{key:'green',tolerance:45,softness:4,spill:45});
      const d=out.getContext('2d').getImageData(0,0,out.width,out.height).data;
      const at=(x,y)=>{const i=(y*out.width+x)*4;return [d[i],d[i+1],d[i+2],d[i+3]];};
      const blue=A.keyedVideo({el:img},img,{key:'blue',tolerance:45,softness:4});
      return {green:at(1,1),red:at(out.width-2,1),blue:{w:blue.width,h:blue.height}};
    }""")
    assert px['green'][3] == 0, px
    assert px['red'][0] > 180 and px['red'][3] == 255, px

    # 时间轴视频片段右键 → 超级键弹窗：改蓝幕 + 循环播放
    page.wait_for_selector('#tlLanes .tl-lane[data-lane="video"] .clip', state='attached')
    clip = page.locator('#tlLanes .tl-lane[data-lane="video"] .clip').first
    clip.scroll_into_view_if_needed()
    clip.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    menu = page.locator('#ctxRoot .ctx-item').filter(has_text='超级键')
    assert menu.count() == 1 and menu.is_enabled(), '视频片段右键应有超级键入口'
    menu.click()
    page.wait_for_selector('#skKey')
    page.select_option('#skKey', 'blue')
    page.locator('#skLoop').click()
    page.locator('#skApply').click()
    page.wait_for_function("()=>/key=blue/.test(MW.getLine(1)) && /loop=1/.test(MW.getLine(1))", timeout=8000)
    idle(page)
    line = page.evaluate('MW.getLine(1)')
    assert 'key=blue' in line and 'loop=1' in line and 'spill=' in line, line
    # 检查器同样显示并读取超级键状态
    page.evaluate("()=>{MW.selectLine(1,{seek:false});MW.S.ui.inspTab='content';MW.Panels.renderInspector();}")
    insp = page.evaluate("()=>{const k=document.querySelector('#inspBody [data-video-field=\"key\"]'),l=document.querySelector('#inspBody [data-video-field=\"loop\"]');return {key:k?.value,loop:l?.value,sk:!!document.querySelector('#inspBody [data-superkey]')};}")
    assert insp['key'] == 'blue' and insp['loop'] == '1' and insp['sk'], insp
    print('PASS 超级键：绿幕 alpha 抠除、视频右键弹窗、循环播放、检查器状态', flush=True)


def script_fixture():
    rows = [f'# 行 {i+1}' for i in range(460)]
    rows[0] = rows[200] = ''
    rows[198] = '[柳在宽]:还有十分钟。'
    rows[209] = '[柳在宽]:' + '台词' * 180
    return '\n'.join(rows)


def check_script_interactions(page):
    """只使用合成文本；同时供离线编辑器夹具和完整工作台调用。"""
    key = page.keyboard.press
    def position(row, tail=False):
        page.evaluate(r'''([row,tail])=>{
          const t=document.querySelector('#rglInput'), rows=t.value.split('\n');
          const p=(row ? rows.slice(0,row).join('\n').length+1 : 0)+(tail?rows[row].length:0);
          t.focus({preventScroll:true});t.setSelectionRange(p,p);
          t.scrollTop=row*parseFloat(getComputedStyle(t).lineHeight)-Math.floor(t.clientHeight*.4);
          t.scrollLeft=tail?t.scrollWidth:0;t.dispatchEvent(new Event('click'));
        }''', [row,tail])
        page.wait_for_timeout(55)
    def state():
        return page.evaluate(r'''()=>{
          const t=document.querySelector('#rglInput'), row=t.value.slice(0,t.selectionStart).split('\n').length;
          return {row,sel:[t.selectionStart,t.selectionEnd,t.selectionDirection],top:t.scrollTop,left:t.scrollLeft,
            source:MW.S.doc.rgl.split('\n')[row-1],focused:document.activeElement===t,
            popup:!document.querySelector('#rglPopup').hidden,active:MW.S.selection.line,
            mirrors:['#rglHighlight','#rglGutter'].map(s=>document.querySelector(s).scrollTop)};
        }''')
    def match(row, src, top):
        s=state()
        assert s['focused'] and s['row']==s['active']==row and s['source']==src and not s['popup'], s
        assert abs(s['top']-top)<=1 and s['mirrors']==[s['top']]*2, s
        return s
    def inside():
        assert page.evaluate('''()=>{const r=document.querySelector('#rglPopup').getBoundingClientRect();
          return r.width>0 && r.height>0 && r.top>=0 && r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight}''')
    position(200)
    before=state();top=before['top']
    assert top>0 and before['row']==201, before
    key('Tab');inside();key('ArrowDown');key('Enter');page.keyboard.insert_text('30')
    page.wait_for_timeout(650)
    after=match(201,'<wait>:30',top)
    assert page.evaluate('MW.S.doc.rgl')==script_fixture().replace('\n\n# 行 202','\n<wait>:30\n# 行 202')
    key('Control+z');match(201,'<wait>:',top)
    key('Control+z');assert match(201,'',top)['sel']==before['sel']
    key('Control+Shift+z');key('Control+y');assert match(201,'<wait>:30',top)['sel']==after['sel']
    page.evaluate("MW.emit('doc')");page.wait_for_timeout(300);match(201,'<wait>:30',top)
    key('Control+z');key('Control+z');match(201,'',top)
    key('Tab');key('End');key('Escape');match(201,'',top)
    page.click('.rgl-rail [data-ract=tab]');page.get_by_role('option',name='切换背景',exact=True).click()
    match(201,'<background>:',top);key('Tab');key('Tab');match(201,'<background>:black',top)
    key('Alt+ArrowUp');match(200,'<background>:black',top)
    key('Alt+ArrowDown');match(201,'<background>:black',top)
    key('Control+z');key('Control+z');match(201,'<background>:black',top)
    key('Alt+F10');key('End');assert page.evaluate("document.activeElement.dataset.ract")== 'intelImport'
    key('Home');key('ArrowDown');key('Enter');match(201,'<background>:',top)
    key('Control+y');match(201,'<background>:black',top)
    assert page.evaluate('''()=>{
      const buttons=Array.from(document.querySelectorAll('.rgl-rail button'));
      return buttons.length===14 && buttons.some(b=>b.dataset.ract==="magic") && buttons.filter(b=>!b.tabIndex).length===1 &&
        buttons.every(b=>b.getAttribute('aria-label') && !b.textContent.trim() &&
          b.querySelector('svg')?.getBBox().width>0 && b.clientHeight>=26 && b.clientWidth>=28);
    }''')
    position(209,True);long=state();assert long['left']>0
    key('Tab');inside();key('Escape');assert state()==long
    key('Tab');page.get_by_role('option',name='逐字',exact=True).click();key('Control+z')
    assert state()==long, state()
    position(0);key('Tab');key('Tab');match(1,'[]:',0);key('Control+z');match(1,'',0)
    assert page.evaluate('''()=>{const el=document.querySelector('#rglInput');
      return el.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',isComposing:true,bubbles:true,cancelable:true}))}''')
    assert not state()['popup']
    key('Shift+Tab');assert not state()['popup']
    position(200);key('Control+f');page.fill('#rglFindQ','十分钟');key('Enter');key('Escape')
    assert state()['row']==199 and state()['focused'],state()
    assert page.evaluate("()=>{const t=document.querySelector('#rglInput');return t.value.slice(t.selectionStart,t.selectionEnd)}")== '十分钟'
    print('PASS script: 460 rows, Tab/IME, focus, selection, scroll, history, redraw, line moves, find and 14 tools',flush=True)


def test_script_interactions(page):
    fresh(page, rgl=script_fixture())
    page.evaluate("""async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}""")
    page.wait_for_selector('#rglInput:not([readonly])')
    check_script_interactions(page)
    # 真工作台再次挂载：旧快照不能写，查找和替换只操作当前集。
    page.evaluate(r"""()=>MWEcho.open({kind:'script',id:'script-snapshot',ep:'快照',rgl:'只读\n\n只读'})""")
    page.wait_for_selector('#rglInput[readonly]')
    assert not page.is_visible('.rgl-rail')
    page.evaluate("MW._normEditor.insert('不得写入')")
    assert page.input_value('#rglInput')=='只读\n\n只读'
    page.focus('#rglInput');page.keyboard.press('Control+f')
    assert page.is_disabled('#rglFindR')
    page.keyboard.press('Escape');page.evaluate('MWEcho.openScript()')
    page.wait_for_selector('#rglInput:not([readonly])')
    page.focus('#rglInput');page.keyboard.press('Control+f')
    page.fill('#rglFindQ',r'行 (11[0-9])');page.check('#rglRegex');page.fill('#rglFindR','场次 $1')
    before=page.evaluate('MW.S.doc.rgl')
    page.keyboard.press('Shift+Enter')
    assert page.evaluate('MW.S.doc.rgl')==before
    page.click('#rglFindBar [data-ract=replaceAll]')
    assert page.evaluate('MW.getLine(110)')=='# 场次 110'
    assert page.evaluate('MW.getLine(119)')=='# 场次 119'
    page.keyboard.press('Escape');page.keyboard.press('Control+z')
    assert page.evaluate('MW.S.doc.rgl')==before
    print('PASS script: read-only snapshot, remount, reverse search, regex groups and undo',flush=True)


def test_viewport_stability(page):
    ev=page.evaluate
    ev("MW.setMode('pro')")
    fresh(page,rgl='\n'.join(f'[柳在宽]:长稿第 {i} 句。' for i in range(260)))
    ev("""()=>{MW.Workbench.reveal('lines');MW.Editor.setMode('script');MW.selectLine(2)}""");idle(page)
    ev("()=>{document.querySelector('#scriptList').scrollTop=7200;document.querySelector('#tlScroll').scrollLeft=4500}");idle(page)
    read="()=>[document.querySelector('#scriptList').scrollTop,document.querySelector('#tlScroll').scrollLeft]"
    old=ev(read);assert old[0]>5000 and old[1]>500,old
    ev("async()=>{MW.selectLine(2);await MW.compileNow();MW.emit('mode')}");idle(page)
    assert ev(read)==old,(old,ev(read))
    ev("MW.setMode('avg')");idle(page)
    ev("()=>document.querySelector('.avg-block-list').scrollTop=5700");idle(page)
    anchor="""()=>{const list=document.querySelector('.avg-block-list'),top=list.getBoundingClientRect().top;
      const row=[...list.querySelectorAll('[data-blk]')].find(e=>e.getBoundingClientRect().bottom>top+4);
      return [MW.getLine(+row.dataset.line),row.getBoundingClientRect().top-top,list.scrollTop]}"""
    a=ev(anchor);assert a[2]>4000,a
    ev("async()=>{await MW.compileNow();MW.AVG.layoutChanged()}");idle(page)
    assert ev(anchor)==a
    ev("MW.insertLineBefore(2,'# 新增一行')");idle(page)
    b=ev(anchor);assert a[0]==b[0] and abs(a[1]-b[1])<=1,(a,b)
    ev('MW.undo()');idle(page)
    c=ev(anchor);assert a[0]==c[0] and abs(a[1]-c[1])<=2,(a,c)
    ev("""()=>{const e=document.querySelector('#avgSearch');e.focus();e.value='长稿';e.setSelectionRange(1,1);
      e.dispatchEvent(new InputEvent('input',{bubbles:true}))}""");idle(page)
    assert ev("document.activeElement.id==='avgSearch'&&document.activeElement.selectionStart===1")
    ev("MW.setMode('pro')");idle(page)
    assert ev(read)==old,(old,ev(read))
    ev("MW.setMode('avg')");idle(page)
    assert page.input_value('#avgSearch')=='长稿'
    ev("MW.setMode('pro')");idle(page)
    print('PASS pro/AVG scroll, recompile, insertion, undo, search and return',old,a,b,c,flush=True)


def test_sound_headers(page):
    ev=page.evaluate
    ev("MW.setMode('pro')")
    base="""[柳在宽]<音效魔术=机器人>:这句变声。
[柳在宽]:这句正常。
<音效预设:夜巡=牛头人 强度=70 音高=-3 回声=20 节奏音=森林语 每=3 首=3 模式=替换>
<全局:音效魔术=夜巡>
[柳在宽]:第一句。
[KP]<音效魔术=空灵呼唤>:第二句。
[柳在宽]<cross=3>:第三句。<w2w=2>
[KP]<音效魔术=关闭>:第四句。
[柳在宽]:第五句。
[KP]:第六句。
<全局:音效魔术=关闭>
[柳在宽]:恢复录音。"""
    fresh(page,rgl=base)
    assert ev('MW.S.diags.errors')==[]
    assert ev('''()=>MW.S.tl.segments.filter(s=>s.dialogue).map(s=>{
      const r=MW.SoundMagic.rules().get(s.line);return [r?.fx?.name||'',MW.Sound.tracks(s).map(c=>c.name).join(),!!MW.Sound.tracks(s).noSpeech]})''')==[
      ['机器人','',False],['','',False],['牛头人','',True],['空灵呼唤','',True],['牛头人','森林语',True],
      ['原声','',False],['牛头人','',True],['牛头人','森林语',True],['原声','',False]]
    assert ev(r'''async()=>{
      const d=MW.S.doc,m=MW.SoundMagic,r=await MW.api.bootstrap();
      const a=await MW.api.exportDoc(d,'rgl'),b=await MW.api.exportDoc(d,'srt'),j=JSON.parse((await MW.api.exportDoc(d,'json')).content);
      const raw="[柳在宽]<cross=3><音效魔术=机器人>:保留<音效魔术=山谷>字样<w2w=2>{门;2}";
      const p=MW.parseLine(raw);
      return r.doc.rgl===d.rgl&&r.doc.meta.describe===d.meta.describe&&a.content.includes(d.rgl)&&b.content.includes('第三句')&&!b.content.includes('音效魔术')&&j.doc.rgl===d.rgl&&j.timeline.totalFrames===MW.S.tl.totalFrames&&
        p.method==='cross=3'&&p.sounds[0]==='门;2'&&p.text==='保留<音效魔术=山谷>字样'&&MW.CommandZh.read(MW.CommandZh.chinese(raw))===raw&&
        m.visual('[KP]\\:回来了')==='[KP]:回来了'&&m.visual('[KP]：中文冒号')==='[KP]:中文冒号';
    }''')
    assert ev(r"""()=>{
      const m=MW.SoundMagic,beat=m.parse('# 节奏音:'+m.quote('音效/提示 <1>'));
      const row='[KP]<节奏音='+m.short(beat)+'>:台词';
      const text=['<全局:节奏音=水滴 每=2>','<全局:音效魔术=林间精灵 句数=1>','[KP]:一','<全局:音效魔术=牛头人>','[KP]:二',row].join('\n');
      const rows=m.plan(text,{segments:[3,5,6].map(line=>({line,dialogue:true,frames:1}))});
      return rows.get(5).beat.name==='水滴'&&rows.get(5).ordinal===2&&rows.get(6).beat.name==='音效/提示 <1>';
    }""")
    ev("MW.SoundStudio.open(5)")
    assert page.get_attribute('[data-sm-combo="夜巡"]','aria-pressed')=='true' and page.is_disabled('#sm-apply')
    ev('MW.Dialogs.close()')
    ev("MW.SoundStudio.open(2)");page.click('[data-sm-combo="林间精灵"]')
    assert not page.is_visible('#sm-pitch')
    page.click('#sm-tune summary');page.focus('#sm-pitch');page.keyboard.press('ArrowLeft')
    page.click('#sm-custom summary');page.fill('#sm-alias','夜巡');assert page.is_disabled('#sm-apply')
    page.fill('#sm-alias','新组合');assert '<音效魔术=新组合>' in page.inner_text('#sm-code')
    page.click('#sm-apply');idle(page)
    assert ev('MW.SoundMagic.rules().get(3).fx.pitch===6&&MW.SoundMagic.rules().get(3).beat.name==="森林语"')
    ev('MW.undo()');idle(page);assert ev('MW.S.doc.rgl')==base
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
    page.wait_for_selector('#rglInput:not([readonly])')
    ev('''()=>{const t=document.querySelector('#rglInput');t.focus();const i=t.value.indexOf(':这句正常');t.setSelectionRange(i,i)}''')
    page.keyboard.press('Tab');page.get_by_role('option',name='音效魔术 · 夜巡',exact=True).click();idle(page)
    assert ev('MW.getLine(2)')=='[柳在宽]<音效魔术=夜巡>:这句正常。'
    page.keyboard.press('Control+z');idle(page);assert ev('MW.S.doc.rgl')==base
    ev('''()=>{const t=document.querySelector('#rglInput');t.focus();const i=t.value.indexOf('正常');t.setSelectionRange(i,i);MW.S.doc.overrides.lines[2]={id:'保留'}}''')
    page.click('[data-ract=magic]');page.click('[data-sm-name="五音不全"]');page.click('#sm-custom summary');page.fill('#sm-alias','走音');page.click('#sm-apply');idle(page)
    assert ev("MW.getLine(3)==='[柳在宽]<音效魔术=走音>:这句正常。' && MW.S.doc.overrides.lines[3]?.id==='保留'")
    assert ev("document.querySelector('#rglInput').selectionStart===document.querySelector('#rglInput').value.indexOf('正常')")
    page.keyboard.press('Control+z');idle(page);assert ev('MW.S.doc.rgl')==base and ev('MW.S.doc.overrides.lines[2]?.id')=='保留'
    page.keyboard.press('Control+y');idle(page);assert ev('MW.S.doc.overrides.lines[3]?.id')=='保留'
    print('PASS single/global/custom, speakers, timing, close, export, Tab, caret, undo/redo',flush=True)


def test_sound_magic(page):
    ev=page.evaluate
    ev("MW.setMode('pro')")
    base='\n'.join(f'[柳在宽]:第 {i} 句。海风吹来了。' for i in range(1,40))
    fresh(page,rgl=base)
    report=ev(r"""()=>{
      const m=MW.SoundMagic,ctx=new OfflineAudioContext(2,1,m.rate),text='海风吹来了，你听到了吗？'.repeat(4);
      const all=[...m.beats.slice(1).map(name=>({beat:m.parse('# 节奏音:'+name),text})),
        ...Object.keys(m.presets).slice(1).map(name=>({fx:m.parse('# 音效魔术:'+name),beat:m.parse('# 节奏音:森林语'),text})),
        ...['door','thunder','paper'].map(k=>({beat:m.parse('# 节奏音:音效/测试'),asset:true,builtin:'sfx:'+k}))];
      for(const spec of all){
        const full=m.render(ctx,spec,null,0,71003).getChannelData(0);
        if(!full.some(x=>Math.abs(x)>.01)||!full.every(Number.isFinite))throw Error('静音或非法采样');
        for(const [pos,len] of [[1067,13038],[32181,21003]]){
          const part=m.render(ctx,spec,null,pos,len).getChannelData(0);
          if(!part.every((v,i)=>Math.abs(v-full[i+pos])<1e-6))throw Error('分段结果漂移 '+JSON.stringify(spec.fx||spec.beat));
        }
      }
      const r=m.parse('# 节奏音:"音效/门 铃，01" 每=3 首=2');
      if(m.parse(m.format(r)).name!=='音效/门 铃，01')throw Error('素材名未保留');
      const seg=MW.segmentOfLine(1),v={voice:true,name:'录音'},s={voice:false,name:'环境音'};
      const test=(mode,n)=>m.arrange(seg,[v,s],{beat:m.parse(`# 节奏音:水滴 每=3 模式=${mode}`),ordinal:n});
      if(test('空白',3).length!==2||test('叠加',3).length!==3||test('替换',1)[0]!==s||!test('替换',1).noSpeech)throw Error('录音分类');
      const rows=m.plan('# 节奏音:森林语 每=3\n1\n# 节奏音:关闭 句数=1\n2\n3',
        {segments:[2,2,4,5].map(line=>({line,frames:12,dialogue:{}}))});
      if(rows.get(5).ordinal!==3||rows.get(4).beat.name!=='关闭')throw Error('切片计数或局部覆盖');
      return all.length;
    }""")
    assert report>=24
    ev("""()=>{MW.selectLine(1);MW.Workbench.reveal('settings');document.querySelector('#inspTabs [data-itab=audio]').click()}""")
    page.click('#inspBody [data-act=magic]');page.click('#sm-third');page.click('[data-sm-name="空灵呼唤"]');page.click('#sm-apply');idle(page)
    assert ev("MW.S.tl.segments.filter(s=>s.dialogue).slice(0,6).map(s=>MW.Sound.tracks(s).length).join('')")== '001001'
    ev("()=>{MW.selectLine(3);MW.setMode('avg')}");idle(page)
    ev("""()=>{for(const n of [5,7,7,7])document.querySelector(`#avgBlocks [data-blk][data-line="${n}"]`)
      .dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))}""");idle(page)
    assert ev('MW.AVG.state.selected')==['blk-3','blk-5','blk-7']
    ev("MW.setMode('pro')");idle(page);ev("MW.setMode('avg')");idle(page)
    assert ev('MW.AVG.state.selected')==['blk-3','blk-5','blk-7']
    page.click('#avgInspector [data-avg-act=magic]');assert page.is_disabled('#sm-range')
    page.click('[data-sm-name="牛头人"]');page.click('#sm-apply');idle(page)
    assert ev('Array.from(MW.SoundMagic.rules().values()).slice(0,6).map(r=>r.fx.name)')==['牛头人','空灵呼唤']*3
    ev('MW.undo()');idle(page);assert ev('MW.AVG.state.selected')==['blk-3','blk-5','blk-7']
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
    page.wait_for_selector('#rglInput:not([readonly])');before=ev('MW.S.doc.rgl')
    ev("""()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.indexOf('第 10 句'),t.value.indexOf('第 14 句')+2,'backward')}""")
    page.click('[data-ract=magic]');assert page.input_value('#sm-count')=='5'
    page.click('[data-sm-name="机器人"]');page.click('#sm-apply');idle(page)
    assert ev("MW.S.doc.rgl.includes('<全局:音效魔术=机器人 句数=5>')&&document.querySelector('#rglInput').selectionDirection==='backward'")
    page.keyboard.press('Control+z');idle(page);assert ev('MW.S.doc.rgl')==before
    print('PASS sound magic: 3 editors, sparse selection, undo, modes, quoted assets and PCM slices',report,flush=True)


def test_builtin_audio_and_normal_keys(page):
    ev=page.evaluate
    assert ev("MW.assetURL('sfx:door').startsWith('blob:')&&MW.assetURL('bgm:snow').startsWith('blob:')&&MW.assetURL('bg:street')===''&&MW.assetURL('tone:重击')===''")
    fresh(page)
    bad=[]
    handler=lambda r: bad.append((r.status,r.url)) if r.status>=400 else None
    page.on('response',handler)
    try:
        ev("()=>{MW.setMode('pro');MW.seekFrame(MW.segmentOfLine(6).start);MW.play()}")
        page.wait_for_timeout(550);ev('MW.pause()')
        assert not bad,bad
        ev("""()=>{
          window.__resetPlay=HTMLMediaElement.prototype.play;
          window.__resetPause=HTMLMediaElement.prototype.pause;
          window.__resetPaused=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'paused');
          Object.defineProperty(HTMLMediaElement.prototype,'paused',{configurable:true,get(){return this.__mwPaused!==false;}});
          HTMLMediaElement.prototype.play=function(){this.__mwPaused=false;window.__plays.push(this.src||this.currentSrc||'');return Promise.resolve();};
          HTMLMediaElement.prototype.pause=function(){this.__mwPaused=true;window.__pauses++;};
          window.__plays=[];window.__pauses=0;
        }""")
        ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
        page.wait_for_selector('#rglInput:not([readonly])');page.wait_for_timeout(150)
        ev("()=>{document.activeElement?.blur?.();MW.pause();MW.seekFrame(100)}")
        t=ev('MW.S.time')
        page.keyboard.press('Space');page.wait_for_timeout(120)
        assert not ev('MW.S.playing') and ev('MW.S.time')==t
        page.keyboard.press('ArrowLeft');page.keyboard.press('Home');page.wait_for_timeout(100)
        assert ev('MW.S.time')==t
        ev("MWEcho.open({id:'media-Audio',kind:'media',type:'Audio'})");page.wait_for_timeout(200)
        audio_before = ev('MW.lines()')
        page.locator('#echoNormal .en-card').filter(has_text='音效_门').first.dblclick();page.wait_for_timeout(250)
        assert any(x.startswith('blob:') for x in ev('window.__plays'))
        assert ev('MW.lines()') == audio_before, '双击媒体库音频只试听，不应往剧本插入任何行'
        plays1 = ev('window.__plays.length')
        page.locator('#echoNormal .en-card').filter(has_text='音效_门').first.dblclick();page.wait_for_timeout(250)
        assert ev('window.__plays.length') == plays1 and ev('window.__pauses') >= 1, '再次双击应停止当前所有播放，不再叠加播放'
        assert ev('MW.lines()') == audio_before, '停止预览不应改动剧本'
        page.locator('#echoNormal .en-card').filter(has_text='音乐_雪夜').first.dblclick();page.wait_for_timeout(250)
        assert ev('window.__plays.length') == plays1 + 1 and any(x.startswith('blob:') for x in ev('window.__plays')), '双击 BGM 卡片应预览播放'
        assert ev('MW.lines()') == audio_before, '双击媒体库 BGM 只预览，不应往剧本插入任何行'
        page.locator('#echoNormal .en-card').filter(has_text='音乐_雪夜').first.dblclick();page.wait_for_timeout(250)
        assert ev('window.__plays.length') == plays1 + 1 and ev('window.__pauses') >= 2, 'BGM 再次双击也应停止当前所有播放'
        assert ev('MW.lines()') == audio_before
        assert not bad,bad
        ev("()=>{HTMLMediaElement.prototype.play=window.__resetPlay;HTMLMediaElement.prototype.pause=window.__resetPause;if(window.__resetPaused)Object.defineProperty(HTMLMediaElement.prototype,'paused',window.__resetPaused);MW.S.view.grid=false;MW.clearFocus();MW.setMode('avg')}");page.wait_for_timeout(250)
        ev("document.activeElement?.blur?.()")
        page.keyboard.press('f');page.keyboard.press('g');page.wait_for_timeout(120)
        assert not ev("document.body.dataset.focus||''") and not ev('MW.S.view.grid')
    finally:
        ev("()=>{if(window.__resetPlay)HTMLMediaElement.prototype.play=window.__resetPlay;if(window.__resetPause)HTMLMediaElement.prototype.pause=window.__resetPause;if(window.__resetPaused)Object.defineProperty(HTMLMediaElement.prototype,'paused',window.__resetPaused);}")
        page.remove_listener('response',handler)
    print('PASS builtin audio blob preview/playback + double-click stop + normal keyboard guards',flush=True)


def test_default_diff_rename_guard(page):
    """立绘设置里 default 是初始立绘，不能重命名差分（按钮禁用 + 入口守卫 + 服务端拒绝）。"""
    ev = page.evaluate
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({id:'char-柳在宽',kind:'char',name:'柳在宽'});}")
    page.wait_for_selector('#echoNormal [data-diffcard]')
    card = page.locator('#echoNormal [data-diffcard]').filter(has_text='柳在宽.default').first
    if card.count():
        card.click(); page.wait_for_timeout(180)
    info = ev("""()=>{
      const rows=[...document.querySelectorAll('#echoNormal .en-row')];
      const row=rows.find(r=>r.querySelector('label')?.textContent==='差分');
      const b=row && [...row.querySelectorAll('button')].find(x=>x.textContent.includes('重命名'));
      return b ? {disabled:!!b.disabled, title:b.title||'', edit:b.getAttribute('data-edit')} : null;
    }""")
    assert info and info['disabled'] and 'default' in info['title'] and not info['edit'], info
    r = ev("""async()=>{try{const doc=MW.S.doc;const out=await MW.api.rename(doc,'subtype','default','改名',{charName:'柳在宽'});return {ok:true,out};}catch(e){return {ok:false,msg:String(e&&e.message||e)};}}""")
    assert not r['ok'] and ('default' in r['msg'] or 'E_DEFAULT_SUBTYPE' in r['msg']), r
    print('PASS 立绘设置：default 初始立绘不可重命名（按钮禁用、入口守卫、服务端拒绝）', flush=True)


def test_bgm_preview_alignment(page):
    """预览从任意句开始：BGM 按时间轴上的生效帧对齐偏移（循环取模），同一首复用同一个 <audio>，不从 0 秒重播。"""
    ev = page.evaluate
    rgl = '\n'.join([
        '<background>:bg:street',
        '<BGM>:音乐_雪夜',
        '[柳在宽]:第一句测试台词。',
        '[柳在宽]:第二句测试台词。',
        '<BGM>:音乐_弦乐',
        '[柳在宽]:第三句测试台词。',
        '[柳在宽]:第四句测试台词。',
        '<BGM>:stop',
        '[柳在宽]:第五句测试台词。',
        '<BGM>:音乐_雪夜',
        '[柳在宽]:第六句测试台词。',
        '[柳在宽]:第七句测试台词。',
        '<wait>:60',
    ])
    fresh(page, rgl=rgl)
    ev("async()=>{await MW.setMode('pro');}")
    info = ev("""()=>{
      const tl=MW.S.tl;
      if(!window.__origAudio)window.__origAudio=window.Audio;
      window.__bgmAudios=[];
      window.Audio=function(src){const a=new window.__origAudio(src);a.__src=String(src||'');window.__bgmAudios.push(a);return a;};
      window.Audio.prototype=window.__origAudio.prototype;
      return {fps:tl.fps,
        segs:tl.segments.map(s=>({line:s.line,start:s.start,end:s.end,frames:s.frames,music:s.scene.music})),
        audio:(tl.audio||[]).map(a=>({k:a.kind,n:a.name,f:a.frame,l:a.line}))};
    }""")
    fps, segs, audio = info['fps'], info['segs'], info['audio']
    # 与舞台同口径的 BGM 段落起点：内核 bgm 生效帧；同名连续重设算同一段。
    runs = []
    for a in audio:
        if a['k'] != 'bgm' or (runs and runs[-1]['n'] == a['n']):
            continue
        runs.append(a)
    def seg_of(line):
        return next(s for s in segs if s['line'] == line and s['frames'] > 0)
    def run_base(line):
        s = seg_of(line)
        base = None
        for r in runs:
            if r['f'] <= s['start'] and r['n'] == s['music']:
                base = r['f']
        return base if base is not None else s['start']
    def snap():
        return ev("""()=>{const a=window.__bgmAudios.at(-1);return a?{t:a.currentTime,dur:a.duration,paused:a.paused,n:window.__bgmAudios.length,time:MW.S.time,playing:MW.S.playing}:null;}""")
    def aligned(line, st, tol=0.6):
        dur = st['dur']
        exp = ((st['time'] - run_base(line)) / fps) % dur
        diff = abs(st['t'] - exp)
        diff = min(diff, dur - diff)
        assert diff < tol, f'第 {line} 行 BGM 应对齐时间轴 {exp:.2f}s（不从 0 秒重播），实际 {st["t"]:.2f}s · {st}'
    def play_line(line):
        ev("(n)=>{MW.pause();MW.selectLine(n,{seek:true});MW.S.sound=true;}", line)
        page.wait_for_timeout(80)
        ev("MW.play()")
        page.wait_for_function("()=>{const a=window.__bgmAudios.at(-1);return !!a && !a.paused && Number.isFinite(a.duration) && a.duration>0;}")
        page.wait_for_timeout(160)
        return snap()
    try:
        # 同一首 BGM：第 3 行句首 0 秒，第 4 行在 3 秒处；不重新创建 <audio>，也不从 0 播。
        st = play_line(3)
        assert st['n'] == 1, st
        aligned(3, st)
        st = play_line(4)
        assert st['n'] == 1, f'同一首 BGM 应复用已有 <audio>，不应新建：{st}'
        aligned(4, st)
        assert st['t'] > 2.0, f'第 4 行应从约 3 秒处继续，实际 {st["t"]:.2f}s'
        # 换曲（第 6 行生效）：新曲按自己的生效帧对齐（第 6 行 0 秒、第 7 行 3 秒）。
        st = play_line(6)
        assert st['n'] == 2, st
        aligned(6, st)
        st = play_line(7)
        assert st['n'] == 2, st
        aligned(7, st)
        # <BGM>:stop 之后的句子没有播放中的 BGM。
        ev("(n)=>{MW.pause();MW.selectLine(n,{seek:true});MW.S.sound=true;}", 9)
        page.wait_for_timeout(80)
        ev("MW.play()")
        page.wait_for_timeout(350)
        assert ev("window.__bgmAudios.every(a=>a.paused)") is True, snap()
        # 静音段暂停后原地继续：不能把停止前缓存的 <audio> 重新播起来。
        ev("MW.pause()")
        page.wait_for_timeout(60)
        ev("MW.play()")
        page.wait_for_timeout(300)
        assert ev("window.__bgmAudios.every(a=>a.paused)") is True, f'静音段继续播放不应恢复旧 BGM：{snap()}'
        # 同名曲子停下后再起（第 11 行）：新的一段从 0 秒开始，第 12 行在 3 秒处。
        st = play_line(11)
        assert st['n'] == 3, st
        aligned(11, st)
        st = play_line(12)
        assert st['n'] == 3, st
        assert st['t'] > 2.0, st
        aligned(12, st)
        # 播放中直接跳到同一首曲子的另一段（第 3 行 → 第 12 行）：不新建、不中断，对齐到第 12 行所在的段。
        st = play_line(3)
        assert st['n'] == 3, st
        page.evaluate("()=>MW.selectLine(12,{seek:true})")
        page.wait_for_timeout(350)
        st = snap()
        assert st['playing'] is True and st['n'] == 3, st
        aligned(12, st, tol=0.8)
        assert st['t'] > 2.0, f'播放中跳转后音乐应定位到新段约 3 秒处，实际 {st["t"]:.2f}s'
    finally:
        ev("()=>{MW.pause();if(window.__origAudio){window.Audio=window.__origAudio;delete window.__origAudio;}delete window.__bgmAudios;}")
    print('PASS 预览 BGM 对齐：按时间轴不从头重播、复用 <audio>、换曲/停下/跳转正确', flush=True)


def test_follow_playback(page):
    """剧本跟随播放：专业/AVG 播放时当前卡片高亮并随进度滚动；【剧本跟随播放】按钮可开关且两种模式同步。"""
    ev = page.evaluate
    lines = [f'[柳在宽]:第 {i} 句跟随播放测试。' for i in range(1, 41)]
    fresh(page, rgl='\n'.join(lines))
    ev("""async()=>{
      MW.pause(); MW.S.speed=10;
      await MW.setMode('pro');
      MW.Editor.setMode('script');
      MW.FollowPlay.set(true);
      MW.selectLine(1,{seek:true});
    }""")
    page.wait_for_selector('#scriptFollowBtn')
    ev("()=>{document.querySelector('#scriptList').scrollTop=0;}")
    page.wait_for_timeout(100)
    st = ev("""()=>({pressed:document.querySelector('#scriptFollowBtn').getAttribute('aria-pressed'),
      top:document.querySelector('#scriptList').scrollTop})""")
    assert st['pressed'] == 'true', st
    assert st['top'] == 0, st

    ev("()=>MW.play()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=10;}", timeout=15000)
    snap_pro = """()=>{const s=MW.segAt(MW.S.time),row=document.querySelector('#scriptList .srow.follow-current'),l=document.querySelector('#scriptList'),b=document.querySelector('#scriptFollowBtn');
      return {line:s&&s.line,follow:row?Number(row.dataset.line):0,top:l.scrollTop,pressed:b&&b.getAttribute('aria-pressed')};}"""
    p1 = ev(snap_pro)
    assert p1['follow'] == p1['line'] and p1['line'] >= 10, p1
    assert p1['top'] > 80, f'专业模式播放推进后剧本列表应跟着滚动：{p1}'
    page.wait_for_function("(l0)=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=l0+5;}", arg=p1['line'], timeout=15000)
    p2 = ev(snap_pro)
    assert p2['follow'] == p2['line'], p2
    assert p2['top'] > p1['top'] + 40, f'专业模式剧本列表应随播放持续推进：{p1} -> {p2}'

    # 点【剧本跟随播放】关闭：高亮消失、列表不再自动滚动；再点恢复。
    ev("()=>document.querySelector('#scriptFollowBtn').click()")
    off = ev("""()=>{const s=MW.segAt(MW.S.time),l=document.querySelector('#scriptList'),b=document.querySelector('#scriptFollowBtn');
      return {pressed:b.getAttribute('aria-pressed'),stored:localStorage.getItem('mw.followPlay'),
        follow:!!document.querySelector('#scriptList .srow.follow-current'),top:l.scrollTop,line:s&&s.line};}""")
    assert off['pressed'] == 'false' and off['stored'] == '0' and not off['follow'], off
    page.wait_for_function("(l0)=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=l0+4;}", arg=off['line'], timeout=15000)
    off2 = ev(snap_pro)
    assert off2['follow'] == 0 and off2['line'] >= off['line'] + 4, off2
    assert abs(off2['top'] - off['top']) <= 2, f'关闭跟随后剧本列表不应自动滚动：{off} -> {off2}'

    ev("()=>document.querySelector('#scriptFollowBtn').click()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time),row=document.querySelector('#scriptList .srow.follow-current');return MW.S.playing&&s&&row&&Number(row.dataset.line)===s.line;}", timeout=8000)
    on = ev(snap_pro)
    assert on['pressed'] == 'true' and on['follow'] == on['line'], on
    assert on['top'] > off2['top'] + 10, f'重新开启跟随后应立刻追到当前句：{off2} -> {on}'
    ev("()=>MW.pause()")
    page.wait_for_timeout(120)
    assert ev("()=>!document.querySelector('#scriptList .srow.follow-current')") is True

    # AVG 模式：试播走右侧预览、只播当前选择的本段；跟随播放按本段高亮滚动，不自动切页签。
    lines2 = [f'[柳在宽]:第一段第 {i} 句。' for i in range(1, 13)]
    lines2.append('<background>:bg:street')
    lines2 += [f'[柳在宽]:第二段第 {i} 句。' for i in range(1, 13)]
    fresh(page, rgl='\n'.join(lines2))
    ev("""async()=>{
      MW.pause(); MW.S.speed=10; MW.FollowPlay.set(true);
      MW.selectLine(5,{seek:true});
      await MW.setMode('avg');
      MW.AVG.enter();
    }""")
    page.wait_for_selector('#avgBlocks .avg-blk')
    if not ev("()=>MW.AVG.state.view==='card'"):
        ev("""()=>{const b=document.querySelector('#avgBlocks [data-view="card"]');if(b)b.click();}""")
        page.wait_for_timeout(180)
    ev("()=>{const l=document.querySelector('#avgBlocks .avg-block-list');if(l)l.scrollTop=0;}")
    page.wait_for_timeout(100)
    avg_btn = ev("""()=>{const b=document.querySelector('#avgFollowBtn'),pb=document.querySelector('#avgPreviewPlay');
      return {pressed:b?.getAttribute('aria-pressed'),text:b?.textContent,preview:pb?.textContent,pvVisible:!!(pb&&pb.getBoundingClientRect().width)};}""")
    assert avg_btn['pressed'] == 'true' and '剧本跟随播放' in avg_btn['text'], avg_btn
    assert avg_btn['pvVisible'] and '试播' in avg_btn['preview'], avg_btn
    tab1 = ev("()=>MW.AVG.state.activeTabId")
    assert tab1, '进入 AVG 应有当前本段页签'

    # 点击「试播」：即使当前选中的是段中间第 5 张卡，也从本段段首开始播整段；右侧预览播放，到段尾自动停，不切到第二段。
    ev("()=>document.querySelector('#avgPreviewPlay').click()")
    first_after_click = ev("()=>({line:MW.segAt(MW.S.time)?.line||0,time:MW.S.time,playing:MW.S.playing})")
    assert first_after_click['playing'] and first_after_click['line'] <= 3, f'试播应从本段段首开始而不是当前选中的第 5 张卡：{first_after_click}'
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=4;}", timeout=15000)
    av = ev("""()=>{const s=MW.segAt(MW.S.time),list=document.querySelector('#avgBlocks .avg-block-list'),
        row=document.querySelector('#avgBlocks [data-blk].follow-current'),b=document.querySelector('#avgFollowBtn'),pb=document.querySelector('#avgPreviewPlay');
      return {line:s&&s.line,follow:row?Number(row.dataset.line):0,top:list?list.scrollTop:-1,
        tab:MW.AVG.state.activeTabId,view:document.body.dataset.avgView,debug:MW.AVG.state.debug,full:MW.AVG.state.perfFullscreen,
        pressed:b&&b.getAttribute('aria-pressed'),proPressed:document.querySelector('#scriptFollowBtn')?.getAttribute('aria-pressed'),
        pvText:pb?.textContent,pvPressed:pb?.getAttribute('aria-pressed'),pvW:document.querySelector('#avgMirror')?.getBoundingClientRect().width||0};}""")
    assert av['view'] == 'script' and not av['debug'] and not av['full'], f'试播不应进入调试或全屏：{av}'
    assert av['follow'] == av['line'] and av['line'] >= 4, av
    assert av['top'] > 0, f'AVG 本段试播时卡片列表应跟随滚动：{av}'
    assert av['tab'] == tab1, f'试播应留在当前本段：{av}'
    assert av['pressed'] == 'true' and av['proPressed'] == 'true', av
    assert '暂停' in av['pvText'] and av['pvPressed'] == 'true' and av['pvW'] > 0, av
    page.wait_for_function("()=>!MW.S.playing", timeout=15000)
    stop1 = ev("""()=>{const s=MW.segAt(MW.S.time),pb=document.querySelector('#avgPreviewPlay');
      return {line:s?.line||0,tab:MW.AVG.state.activeTabId,pvText:pb?.textContent,pvPressed:pb?.getAttribute('aria-pressed'),
        follow:!!document.querySelector('#avgBlocks [data-blk].follow-current')};}""")
    assert 1 <= stop1['line'] <= 12, f'本段试播应停在第一段内：{stop1}'
    assert stop1['tab'] == tab1, f'本段试播不应自动切到第二段：{stop1}'
    assert '试播' in stop1['pvText'] and stop1['pvPressed'] == 'false' and not stop1['follow'], stop1

    # 关闭跟随播放：本段内播放推进但不高亮、不滚动；重新开启立刻追到当前句。
    ev("()=>document.querySelector('#avgPreviewPlay').click()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=3;}", timeout=10000)
    ev("()=>document.querySelector('#avgFollowBtn').click()")
    aoff = ev("""()=>{const l=document.querySelector('#avgBlocks .avg-block-list'),b=document.querySelector('#avgFollowBtn');
      return {pressed:b.getAttribute('aria-pressed'),stored:localStorage.getItem('mw.followPlay'),
        follow:!!document.querySelector('#avgBlocks [data-blk].follow-current'),top:l.scrollTop,
        line:MW.segAt(MW.S.time)?.line,tab:MW.AVG.state.activeTabId,
        proPressed:document.querySelector('#scriptFollowBtn')?.getAttribute('aria-pressed')};}""")
    assert aoff['pressed'] == 'false' and aoff['stored'] == '0' and not aoff['follow'], aoff
    assert aoff['proPressed'] == 'false', aoff
    page.wait_for_function("(l0)=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=l0+3;}", arg=aoff['line'], timeout=12000)
    aoff2 = ev("""()=>{const s=MW.segAt(MW.S.time),l=document.querySelector('#avgBlocks .avg-block-list');
      return {line:s?.line||0,follow:!!document.querySelector('#avgBlocks [data-blk].follow-current'),top:l.scrollTop,tab:MW.AVG.state.activeTabId};}""")
    assert not aoff2['follow'] and aoff2['line'] >= aoff['line'] + 3, aoff2
    assert abs(aoff2['top'] - aoff['top']) <= 2, f'AVG 关闭跟随后不应自动滚动：{aoff} -> {aoff2}'
    ev("()=>document.querySelector('#avgFollowBtn').click()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time),row=document.querySelector('#avgBlocks [data-blk].follow-current');return MW.S.playing&&s&&row&&Number(row.dataset.line)===s.line;}", timeout=8000)
    aon = ev("""()=>{const s=MW.segAt(MW.S.time),list=document.querySelector('#avgBlocks .avg-block-list'),
        row=document.querySelector('#avgBlocks [data-blk].follow-current'),b=document.querySelector('#avgFollowBtn');
      const lr=list?.getBoundingClientRect(),rr=row?.getBoundingClientRect();
      return {line:s&&s.line,follow:row?Number(row.dataset.line):0,top:list?list.scrollTop:-1,
        tab:MW.AVG.state.activeTabId,pressed:b&&b.getAttribute('aria-pressed'),
        proPressed:document.querySelector('#scriptFollowBtn')?.getAttribute('aria-pressed'),
        visible:!!(lr&&rr&&rr.top>=lr.top-2&&rr.bottom<=lr.bottom+2)};}""")
    assert aon['pressed'] == 'true' and aon['proPressed'] == 'true' and aon['follow'] == aon['line'], aon
    assert aon['tab'] == tab1 and aon['visible'], aon
    ev("()=>MW.pause()")
    page.wait_for_timeout(120)
    assert ev("()=>!document.querySelector('#avgBlocks [data-blk].follow-current')") is True

    # 切到第二段（页签/树）后试播：只从第二段开头播，停在第二段结尾。
    ev("""()=>{const fr=[...document.querySelectorAll('#avgTree .avg-fr')].find(el=>el.textContent.includes('雪夜街道'));
      if(fr)fr.click();}""")
    page.wait_for_timeout(250)
    tab2 = ev("()=>MW.AVG.state.activeTabId")
    assert tab2 and tab2 != tab1, (tab1, tab2)
    ev("()=>document.querySelector('#avgPreviewPlay').click()")
    page.wait_for_function("()=>MW.S.playing", timeout=8000)
    start2 = ev("()=>({line:MW.segAt(MW.S.time)?.line||0,tab:MW.AVG.state.activeTabId})")
    assert start2['line'] >= 13 and start2['tab'] == tab2, f'试播应从当前本段的开头开始：{start2}'
    page.wait_for_function("()=>!MW.S.playing", timeout=15000)
    stop2 = ev("()=>({line:MW.segAt(MW.S.time)?.line||0,tab:MW.AVG.state.activeTabId})")
    assert 13 <= stop2['line'] <= 25 and stop2['tab'] == tab2, f'第二段试播应停在本段内：{stop2}'
    ev("()=>{MW.FollowPlay.set(true);}")
    print('PASS 剧本跟随播放：专业滚动/开关；AVG 试播走右侧预览、只播当前本段并跟随滚动不切页签', flush=True)


def test_avg_source_gap_drag_toolbar(page):
    """AVG：源码视图直接改对应剧本行、卡片间隔右键插入台词/演出、拖入转场不切碎片段、工具条小三点不截断。"""
    ev = page.evaluate
    lines = ['<background>:bg:street', '[柳在宽]:第一句', '[柳在宽]:第二句', '[柳在宽]:第三句', '[柳在宽]:第四句', '[柳在宽]:第五句']
    fresh(page, rgl='\n'.join(lines))
    ev("async()=>{MW.pause();MW.FollowPlay.set(true);await MW.setMode('avg');MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk')
    ev("()=>{try{MW.Dialogs.close();MW.Atelier?.finish?.();}catch{}}")

    # 1) 源码视图 = 对应剧本 RGL 原文，可直接编辑写回
    ev("()=>document.querySelector('#avgBlocks [data-view=\"text\"]').click()")
    page.wait_for_selector('#avgBlocks [data-avg-raw="1"]')
    src = ev("()=>[...document.querySelectorAll('#avgBlocks [data-avg-raw]')].map(i=>i.value)")
    assert len(src) == 6 and 'bg:street' in src[0] and '第一句' in src[1] and src[1].startswith('[柳在宽]'), src
    inp = page.locator('#avgBlocks [data-avg-raw="1"]')
    inp.fill(inp.input_value().replace('bg:street', 'bg:hall'))
    inp.press('Enter')
    page.wait_for_function("()=>MW.getLine(1)==='<background>:bg:hall'", timeout=8000)
    page.wait_for_timeout(250)
    inp2 = page.locator('#avgBlocks [data-avg-raw="2"]')
    inp2.fill('[崔]:改后的第一句')
    inp2.press('Enter')
    page.wait_for_function("()=>MW.getLine(2)==='[崔]:改后的第一句'", timeout=8000)
    page.wait_for_timeout(250)
    assert ev("()=>MW.S.doc.rgl.split('\\n')[0]") == '<background>:bg:hall', '源码修改应写回第 1 行真实剧本'
    assert ev("()=>MW.S.doc.rgl.split('\\n')[1]") == '[崔]:改后的第一句', '源码修改应写回第 2 行真实剧本'

    # 2) 卡片间隔右键：出现插入台词 / 背景 / 演出菜单
    ev("()=>document.querySelector('#avgBlocks [data-view=\"card\"]').click()")
    page.wait_for_selector('#avgBlocks .avg-blk')
    page.wait_for_timeout(180)
    def gap_xy(a, b):
        return ev("""([a,b])=>{const list=document.querySelector('#avgBlocks .avg-block-list');
          const ca=list.querySelector(`[data-blk][data-line="${a}"]`), cb=list.querySelector(`[data-blk][data-line="${b}"]`);
          const ra=ca.getBoundingClientRect(), rb=cb.getBoundingClientRect();
          return {x:ra.left+80, y:(ra.bottom+rb.top)/2};}""", [a, b])
    xy = gap_xy(2, 3)
    page.mouse.click(xy['x'], xy['y'], button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    labels = [t.strip() for t in page.locator('#ctxRoot .ctx-item').all_inner_texts()]
    assert any('插入台词' in t for t in labels) and any('插入背景' in t for t in labels) and any('插入演出' in t for t in labels), labels
    page.locator('#ctxRoot .ctx-item').filter(has_text='在此处插入台词').click()
    page.wait_for_function("()=>MW.lines().length===7", timeout=8000)
    page.wait_for_timeout(300)
    assert ev("()=>MW.getLine(3)") == '[崔]:新台词', ev("()=>MW.lines()")
    xy = gap_xy(3, 4)
    page.mouse.click(xy['x'], xy['y'], button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    page.locator('#ctxRoot .ctx-item').filter(has_text='插入演出').click()
    page.wait_for_selector('#avgInsertMenu')
    page.locator('#avgInsertSearch').fill('闪白')
    page.wait_for_timeout(120)
    page.locator('#avgInsertMenu button[data-col]').filter(has_text='闪白').first.click()
    page.wait_for_function("()=>MW.lines().length===8", timeout=8000)
    page.wait_for_timeout(300)
    assert '<fx>:flash' in ev("()=>MW.getLine(4)"), ev("()=>MW.lines()")

    # 3) 拖入转场：插入到鼠标所在间隔，不把后文切到新片段，更不会跑到段尾
    fresh(page, rgl='\n'.join(['<background>:bg:street', '[柳在宽]:第一句', '[柳在宽]:第二句', '[柳在宽]:第三句']))
    ev("async()=>{MW.pause();await MW.setMode('avg');MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk')
    page.wait_for_timeout(200)
    tab_before = ev("()=>MW.AVG.state.activeTabId")
    dragged = ev("""async ()=>{
      const list=document.querySelector('#avgBlocks .avg-block-list'), cards=[...list.querySelectorAll('[data-blk]')];
      const card=cards.find(c=>c.dataset.line==='3'), r=card.getBoundingClientRect();
      const bridge=document.querySelector('#swStrip [data-bridge="transition"]'), dt=new DataTransfer();
      const x=r.left+80, y=r.top+4;
      bridge.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
      card.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
      await new Promise(res=>setTimeout(res,80));
      const gap=document.querySelector('.sw-gap');
      const gapText=gap?gap.textContent.trim():null;
      (gap||card).dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
      await new Promise(res=>setTimeout(res,1000));
      return {gapText,lines:MW.lines(),tab:MW.AVG.state.activeTabId,tabs:document.querySelectorAll('#avgBlocks .avg-tab').length,
        cards:document.querySelectorAll('#avgBlocks [data-blk]').length,sel:MW.S.selection.line};
    }""")
    assert dragged['gapText'] and '第 3 行' in dragged['gapText'], dragged
    assert dragged['lines'][0] == '<background>:bg:street' and dragged['lines'][1] == '[柳在宽]:第一句', dragged['lines']
    assert dragged['lines'][2].startswith('<transition>:') and dragged['lines'][3] == '<background>:bg:street', dragged['lines']
    assert dragged['lines'][4] == '[柳在宽]:第二句' and len(dragged['lines']) == 6, dragged['lines']
    assert dragged['tab'] == tab_before and dragged['tabs'] == 1, f'拖入同景转场不应切出新片段页签：{dragged}'
    assert dragged['cards'] == 6, f'后文卡片应留在当前片段（不应只剩前几张）：{dragged}'

    # 4) 工具条小三点不被截断（窄宽度换行而不是横向裁切），跟随播放按钮可见
    page.set_viewport_size({'width': 900, 'height': 800})
    page.wait_for_timeout(250)
    tb = ev("""()=>{const bar=document.querySelector('#avgBlocks .avg-toolbar');
      const more=document.querySelector('#swMore summary'), follow=document.querySelector('#avgFollowBtn');
      const br=bar.getBoundingClientRect(), mr=more?.getBoundingClientRect(), fr=follow?.getBoundingClientRect();
      return {sw:bar.scrollWidth,cw:bar.clientWidth,barRight:br.right,barBottom:br.bottom,
        more:mr?{l:mr.left,r:mr.right,t:mr.top,b:mr.bottom,w:mr.width,h:mr.height}:null,
        follow:fr?{w:fr.width,h:fr.height,r:fr.right}:null};}""")
    assert tb['sw'] <= tb['cw'] + 1, f'工具条不应横向溢出裁切：{tb}'
    assert tb['more'] and tb['more']['w'] > 8 and tb['more']['h'] > 8, tb
    assert tb['more']['l'] >= tb['barRight'] - 9999 and tb['more']['r'] <= tb['barRight'] + 1, f'小三点按钮不应被右侧截断：{tb}'
    assert tb['follow'] and tb['follow']['w'] > 40 and tb['follow']['r'] <= tb['barRight'] + 1, f'跟随播放按钮应可见：{tb}'
    page.locator('#swMore summary').click()
    page.wait_for_timeout(120)
    pop = ev("()=>{const d=document.querySelector('#swMore[open]>div')?.getBoundingClientRect();return d?{w:d.width,h:d.height,r:d.right,b:d.bottom}:null;}")
    assert pop and pop['w'] > 60 and pop['h'] > 40 and pop['r'] <= 901 and pop['b'] <= 801, f'更多菜单不应被裁切：{pop}'
    page.keyboard.press('Escape')
    page.set_viewport_size({'width': 1440, 'height': 900})
    print('PASS AVG：源码编辑写回剧本、间隔右键插入台词/演出、拖入转场不切碎片段/不跑到段尾、小三点不截断', flush=True)


def test_emprojects_save(page):
    """本机保存改为 projects/<名>.emprojects 单文件：列表/打开/弹窗/旧版文件夹兼容/删除。"""
    ev = page.evaluate
    fresh(page, rgl='[柳在宽]:单文件工程测试。\n[柳在宽]:第二句。')
    info = ev("""async()=>{
      const title='单文件工程测试';
      MW.S.doc.meta.name=title;
      const r=await MW.saveProject(false,title);
      const list=await MW.api.projects();
      const loaded=await MW.api.load(r.name);
      return {path:r.path,name:r.name,dir:MW.S.server.projectsDir,items:list.projects,
        loadedRgl:loaded.doc.rgl,mediaSource:loaded.mediaSource};
    }""")
    proj_dir = Path(info['dir']).resolve()
    file = Path(info['path']).resolve()
    assert file.is_file() and file.name.endswith('.emprojects'), info
    assert file.parent == proj_dir, (file, proj_dir)
    assert not (proj_dir / info['name']).exists(), f'不应再生成同名工程文件夹：{info}'
    env = json.loads(file.read_text(encoding='utf-8'))
    assert env.get('format') == 'emprojects' and env.get('version') == 1, env.keys()
    assert '[柳在宽]:单文件工程测试。' in env['doc']['rgl'], env['doc']['rgl'][:80]
    row = next(p for p in info['items'] if p['name'] == info['name'])
    assert row.get('format') == 'emprojects' and row.get('file') == info['name'] + '.emprojects', row
    assert row.get('title') == '单文件工程测试' and row.get('hasScript') is True, row
    assert info['loadedRgl'].startswith('[柳在宽]:单文件工程测试。'), info

    # 工程弹窗里显示 .emprojects 文件名
    ev("()=>MW.Dialogs.openProject()")
    page.wait_for_selector('#modalRoot .project-row')
    meta = page.locator('#modalRoot .project-row .pr-meta').first.inner_text()
    assert '.emprojects' in meta, meta
    ev("()=>{try{MW.Dialogs.close();}catch{}}")

    # 通过服务和页面重新打开单文件工程
    opened = ev("""async(name)=>{const r=await MW.replaceProject(()=>MW.api.load(name));return r?r.doc.rgl:null;}""", info['name'])
    assert opened and opened.startswith('[柳在宽]:单文件工程测试。'), opened
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=12000)

    # 旧版文件夹工程仍可列出和打开（project.json + script.rgl）
    legacy = proj_dir / '旧版文件夹工程'
    legacy.mkdir()
    (legacy / 'project.json').write_text(json.dumps(env['doc'], ensure_ascii=False), encoding='utf-8')
    (legacy / 'script.rgl').write_text(env['doc']['rgl'], encoding='utf-8')
    legacy_info = ev("""async()=>{const list=await MW.api.projects();const r=await MW.api.load('旧版文件夹工程');
      return {items:list.projects,rgl:r.doc.rgl};}""")
    lrow = next(p for p in legacy_info['items'] if p['name'] == '旧版文件夹工程')
    assert lrow.get('format') == 'legacy' and lrow.get('file') == '旧版文件夹工程', lrow
    assert legacy_info['rgl'].startswith('[柳在宽]:单文件工程测试。'), legacy_info

    # 删除：单文件工程消失；旧版文件夹也能删除
    left = ev("""async(names)=>{for(const n of names)await MW.api.deleteProject(n);
      const list=await MW.api.projects();return list.projects.map(p=>p.name);}""", [info['name'], '旧版文件夹工程'])
    assert info['name'] not in left and '旧版文件夹工程' not in left, left
    assert not file.exists() and not legacy.exists(), (file, legacy)
    print('PASS 本机工程保存为 .emprojects 单文件：保存/列表/弹窗显示/重开/旧版文件夹兼容/删除', flush=True)


def test_episode_script_menu(page):
    """左侧剧本文件右键：上移/下移/删除，顺序写回 .rgpj，删除当前集自动切换，并备份原工程。"""
    ev = page.evaluate
    fresh(page)
    content = ev("async()=>{const r=await MW.api.exportDoc(MW.S.doc,'rgpj',false);return r.content;}")
    obj = json.loads(content)
    entry = obj['logfile']['剧本']
    obj['logfile'] = {'第二集': entry, '第三集': entry, '第一集': entry}
    path = TMP / '剧本顺序测试.rgpj'
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=4), encoding='utf-8')
    try:
        opened = ev("""async(path)=>{const r=await MW.replaceProject(()=>MW.api.rgpjOpen(path,'第一集'),{source:true});
          return r?{episode:r.episode,episodes:MW.S.episodes}:null;}""", str(path))
        assert opened and opened['episode'] == '第一集' and opened['episodes'] == ['第一集', '第三集', '第二集'], opened
        ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
        page.wait_for_selector('#echoNormal .en-file[data-script-file]')

        def rows():
            return ev("()=>[...document.querySelectorAll('#echoNormal .en-file[data-script-file]')].map(b=>b.dataset.scriptFile)")

        def menu_for(ep):
            page.locator('#echoNormal .en-file[data-script-file]').filter(has_text=ep).first.click(button='right')
            page.wait_for_selector('#ctxRoot .ctx-menu')
            text = page.locator('#ctxRoot .ctx-menu').inner_text()
            assert '上移' in text and '下移' in text and '删除' in text and '保存工程' in text, text
            return page.locator('#ctxRoot .ctx-menu')

        # 第三集（索引1）上移
        menu = menu_for('第三集')
        page.locator('#ctxRoot .ctx-item').filter(has_text='上移').click()
        page.wait_for_function("()=>[...document.querySelectorAll('#echoNormal .en-file[data-script-file]')].map(b=>b.dataset.scriptFile).join('|')==='第三集|第一集|第二集'")
        for _ in range(40):
            disk = json.loads(path.read_text(encoding='utf-8'))
            if disk.get('_moworkshop', {}).get('episodeOrder') == ['第三集', '第一集', '第二集']:
                break
            time.sleep(.1)
        assert disk.get('_moworkshop', {}).get('episodeOrder') == ['第三集', '第一集', '第二集'], disk.get('_moworkshop')

        # 首项上移禁用、末项下移禁用
        page.locator('#echoNormal .en-file[data-script-file]').filter(has_text='第三集').first.click(button='right')
        page.wait_for_selector('#ctxRoot .ctx-menu')
        up_dis = page.locator('#ctxRoot .ctx-item').filter(has_text='上移').is_disabled()
        page.keyboard.press('Escape')
        assert up_dis
        page.locator('#echoNormal .en-file[data-script-file]').filter(has_text='第二集').first.click(button='right')
        page.wait_for_selector('#ctxRoot .ctx-menu')
        down_dis = page.locator('#ctxRoot .ctx-item').filter(has_text='下移').is_disabled()
        page.keyboard.press('Escape')
        assert down_dis

        # 删除非当前剧本 第三集（需确认）
        menu_for('第三集')
        page.locator('#ctxRoot .ctx-item').filter(has_text='删除').click()
        page.wait_for_selector('#nativeDialogRoot [data-r="1"]')
        page.click('#nativeDialogRoot [data-r="1"]')
        page.wait_for_function("()=>[...document.querySelectorAll('#echoNormal .en-file[data-script-file]')].map(b=>b.dataset.scriptFile).join('|')==='第一集|第二集'")
        disk = json.loads(path.read_text(encoding='utf-8'))
        assert '第三集' not in disk['logfile'] and set(disk['logfile']) == {'第一集', '第二集'}, disk.get('logfile')
        assert disk.get('_moworkshop', {}).get('episodeOrder') == ['第一集', '第二集'], disk.get('_moworkshop')
        backups = list((path.parent / 'backup').glob('*.rgpj'))
        assert backups, '删除前应创建 .rgpj 备份'

        # 删除当前剧本 第一集：自动切到剩余剧本 第二集
        menu_for('第一集')
        page.locator('#ctxRoot .ctx-item').filter(has_text='删除').click()
        page.wait_for_selector('#nativeDialogRoot [data-r="1"]')
        page.click('#nativeDialogRoot [data-r="1"]')
        page.wait_for_function("()=>MW.S.episodes.join('|')==='第二集'")
        page.wait_for_function("()=>MW.S.source && MW.S.source.episode==='第二集'")
        assert rows() == ['第二集']
        disk = json.loads(path.read_text(encoding='utf-8'))
        assert set(disk['logfile']) == {'第二集'}
        # 只剩一集时删除按钮禁用
        page.locator('#echoNormal .en-file[data-script-file]').first.click(button='right')
        page.wait_for_selector('#ctxRoot .ctx-menu')
        assert page.locator('#ctxRoot .ctx-item').filter(has_text='删除').is_disabled()
        page.keyboard.press('Escape')
        print('PASS 剧本文件右键：上移/下移/删除，顺序与删除写回 .rgpj，当前集删除后自动切换并备份', flush=True)
    finally:
        path.unlink(missing_ok=True)
        if (path.parent / 'backup').is_dir():
            for f in (path.parent / 'backup').glob('*'):
                if '剧本顺序测试' in f.name:
                    f.unlink(missing_ok=True)


def test_interactive_slide_transition(page):
    """互动模式开启/关闭：普通站位 -> 座位、座位 -> 普通站位都带滑动过渡，不是硬切。"""
    ev = page.evaluate
    lines = [
        '[柳在宽]:普通站位',
        '<interactive:turn>:on',
        '[柳在宽]:进入互动',
        '<interactive:turn>:off',
        '[柳在宽]:回到普通',
    ]
    media = "liu = Animation(filepath='char:liu',pos=(120,1080),height=1010,scale=1.0,anchor='bottom')"
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tliu\tNA\tNA\t0\t0"
    fresh(page, rgl='\n'.join(lines), media=media, chars=chars)
    ev("async()=>{await MW.setMode('pro');}")
    info = ev("""()=>{
      const pick=(line)=>{
        const seg=MW.segmentOfLine(line), st=MW.stmtOfLine(line);
        const sp=seg&&seg.scene&&seg.scene.sprites&&seg.scene.sprites.find(x=>x.name==='柳在宽');
        return sp?{line,start:st?st.start:seg.start,x:sp.x,slide:sp.slide||null,
          interactive:!!sp.interactive,enterDur:sp.interactive?sp.interactive.enterDur:0}:null;
      };
      const normal=pick(1), opening=pick(3), closing=pick(5);
      const at=(obj,t)=>{const s=MW.FrameLayout.slideState({slide:obj},t);return {dx:s.dx,dy:s.dy};};
      return {normal, opening, closing, hasSlideState:typeof MW.FrameLayout.slideState==='function',
        openStart:opening&&opening.slide?at(opening.slide,opening.slide.start):null,
        openMid:opening&&opening.slide?at(opening.slide,opening.slide.start+opening.slide.dur/2):null,
        openEnd:opening&&opening.slide?at(opening.slide,opening.slide.start+opening.slide.dur):null,
        backStart:closing&&closing.slide?at(closing.slide,closing.slide.start):null,
        backEnd:closing&&closing.slide?at(closing.slide,closing.slide.start+closing.slide.dur):null};
    }""")
    assert info['hasSlideState'], info
    assert info['normal'] and info['normal']['slide'] is None and info['normal']['interactive'] is False, info['normal']
    op = info['opening']; assert op and op['interactive'] and abs(op['x'] - 460.0) < 0.01, op
    sl = op['slide']; assert sl and sl['start'] == op['start'] and sl['dur'] == 15, op
    assert abs(sl['dx'] - (120.0 - 460.0)) < 0.01 and abs(sl['dy']) < 0.01, sl
    assert op['enterDur'] == 0, f'滑向座位时不应叠加画外滑入淡入：{op}'
    assert abs(info['openStart']['dx'] - (120.0 - 460.0)) < 0.01, info['openStart']
    assert abs(info['openMid']['dx'] + 170.0) < 0.01, info['openMid']
    assert abs(info['openEnd']['dx']) < 0.01, info['openEnd']

    cl = info['closing']; assert cl and cl['interactive'] is False and abs(cl['x'] - 120.0) < 0.01, cl
    bk = cl['slide']; assert bk and bk['start'] == cl['start'] and bk['dur'] == 15, cl
    assert abs(bk['dx'] - (460.0 - 120.0)) < 0.01 and abs(bk['dy']) < 0.01, bk
    assert abs(info['backStart']['dx'] - (460.0 - 120.0)) < 0.01, info['backStart']
    assert abs(info['backEnd']['dx']) < 0.01, info['backEnd']
    print('PASS 互动模式开关滑动过渡：普通站位->座位 / 座位->普通站位，起止偏移正确', flush=True)


def test_complete_emprojects_bundle(page):
    """打开旧 .rgpj 后保存：生成一个包含全部剧集的 .emprojects，不覆盖原 .rgpj，不拆成多份。"""
    ev = page.evaluate
    fresh(page)
    title = '完整工程测试'
    merged = ev("""async(title)=>{
      const base=MW.S.doc, out={};
      for(const ep of ['第一集','第二集','第三集']){
        const d=structuredClone(base);
        d.meta={...d.meta,name:title};
        d.rgl='[A]:'+ep+'的内容。';
        const res=await fetch('/api/export',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({doc:d,format:'rgpj',episode:ep})});
        const j=await res.json(); if(!j.ok) throw Error(j.error?.message||'export failed');
        out[ep]=JSON.parse(j.content);
      }
      const all=out['第一集'];
      all.config={...all.config,Name:title};
      all.logfile={'第一集':out['第一集'].logfile['第一集'],'第二集':out['第二集'].logfile['第二集'],'第三集':out['第三集'].logfile['第三集']};
      return JSON.stringify(all);
    }""", title)
    path = TMP / '完整工程测试.rgpj'
    path.write_text(merged, encoding='utf-8')
    original_bytes = path.read_bytes()
    try:
        opened = ev("""async(path)=>{const r=await MW.replaceProject(()=>MW.api.rgpjOpen(path,'第一集'),{source:true});
          return {episode:r.episode,episodes:MW.S.episodes,title:MW.S.doc.meta.name};}""", str(path))
        assert opened['episode'] == '第一集' and opened['title'] == title, opened
        # 保存：本地只生成一个完整工程的 .emprojects
        saved = ev("""async()=>{const r=await MW.saveProject(false);return {r,lb:MW.S.localBundle,eps:MW.S.episodes,src:MW.S.source};}""")
        assert saved['r'].get('bundle') is True, saved['r']
        assert saved['eps'] == opened['episodes'], saved
        assert saved['lb'] and saved['lb']['episodes'] == saved['eps'], saved
        proj_dir = Path(ev('MW.S.server.projectsDir'))
        bundle_file = proj_dir / (title + '.emprojects')
        assert bundle_file.is_file(), list(proj_dir.glob('*.emprojects'))
        assert path.read_bytes() == original_bytes, '普通保存不应覆盖或改写原 .rgpj'
        assert not list(proj_dir.glob(title + '·*.emprojects')), '不应再生成分期 .emprojects'
        env = json.loads(bundle_file.read_text(encoding='utf-8'))
        assert env.get('format') == 'emprojects' and env.get('version') == 1, env.keys()
        assert env.get('episode') == '第一集' and env.get('episodes') == saved['eps'], (env.get('episode'), env.get('episodes'))
        assert set(env.get('docs', {})) == {'第一集', '第二集', '第三集'}, env.get('docs', {}).keys()
        for ep in ('第一集', '第二集', '第三集'):
            assert ep + '的内容' in env['docs'][ep]['rgl'], (ep, env['docs'][ep]['rgl'])

        # 重新打开本地完整工程：不依赖原 .rgpj 也能切换全部剧本
        path.unlink()
        loaded = ev("""async(name)=>{await MW.loadProject(name);
          return {src:MW.S.source,eps:MW.S.episodes,lb:MW.S.localBundle,ep:MW.currentEpisode(),rgl:MW.S.doc.rgl};}""", title)
        assert loaded['src'] is None and loaded['eps'] == saved['eps'] and loaded['ep'], loaded
        assert loaded['lb'] and '第一集' in loaded['rgl'], loaded
        switched = ev("""async()=>{await MWEcho.openEpisode('第二集');
          await new Promise(r=>setTimeout(r,200));
          return {ep:MW.currentEpisode(),rgl:MW.S.doc.rgl,eps:MW.S.episodes,src:MW.S.source};}""")
        assert switched['ep'] == '第二集' and '第二集的内容' in switched['rgl'], switched
        assert switched['eps'] == saved['eps'] and switched['src'] is None, switched
        # 本地完整工程的右键顺序/删除也写回同一个 .emprojects
        reordered = ev("""async()=>{const r=await MW.api.projectEpisodes('reorder',{order:['第三集','第一集','第二集']});
          return r;}""")
        assert reordered['episodes'] == ['第三集', '第一集', '第二集'], reordered
        deleted = ev("""async()=>{const r=await MW.api.projectEpisodes('delete',{episode:'第三集'});return r;}""")
        assert deleted.get('removed') and deleted['episodes'] == ['第一集', '第二集'], deleted
        env = json.loads(bundle_file.read_text(encoding='utf-8'))
        assert set(env['docs']) == {'第一集', '第二集'} and env['episodes'] == ['第一集', '第二集'], env
        print('PASS 完整工程 .emprojects：旧 .rgpj 保存为单文件全剧集、不覆盖原稿、重开可切换/排序/删除', flush=True)
    finally:
        path.unlink(missing_ok=True)
        bundle = TMP / '完整工程测试.emprojects'
        bundle.unlink(missing_ok=True)


def test_fx_target_and_tab(page):
    """<特效:震屏=背景> 语法、只震背景标记、中文显示回译与连续 Tab 补全。"""
    import re
    ev = page.evaluate
    info = ev("""()=>({shown:MW.CommandZh.show('<fx:shake=background>:strength=16,dur=24'),
      read:MW.CommandZh.read('<特效:震屏=背景>:力度=16,时长=24'),
      plain:MW.CommandZh.show('<fx>:shake,strength=16,dur=24')})""")
    assert info['shown'] == '<特效:震屏=背景>:力度=16,时长=24', info
    assert info['read'] == '<fx:shake=background>:strength=16,dur=24', info
    assert info['plain'] == '<特效>:震屏,力度=16,时长=24', info
    fresh(page, rgl='<fx:shake=background>:strength=16,dur=24\n[柳在宽]:震一下。\n<fx>:shake,strength=16,dur=24\n[柳在宽]:再震一下。')
    compiled = ev("""()=>MW.S.tl.segments.filter(s=>s.scene&&s.scene.shake>0).map(s=>({
      line:s.line,shake:s.scene.shake,target:s.scene.fxParams?.target||''}))""")
    assert compiled and compiled[0]['target'] == 'background' and compiled[0]['shake'] == 16, compiled
    assert any(c['target'] == '' and c['shake'] == 16 for c in compiled), compiled

    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
    page.wait_for_selector('#rglInput:not([readonly])')
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')

    def choose(text):
        page.wait_for_selector('#rglPopup:not([hidden])')
        btn = page.locator('#rglPopup button').filter(has_text=re.compile(r'^\s*' + re.escape(text) + r'\s*$')).first
        assert btn.count(), (text, page.locator('#rglPopup').inner_text())
        btn.click(); page.wait_for_timeout(90)

    page.keyboard.press('Tab'); choose('特效（可选目标）')
    page.keyboard.press('Tab'); choose('震屏')
    page.keyboard.press('Tab'); choose('只震背景')
    page.keyboard.press('Tab'); choose('力度=')
    page.keyboard.press('Tab'); choose('16')
    page.keyboard.press('Tab'); choose('，时长=')
    page.keyboard.press('Tab'); choose('24')
    page.keyboard.press('Escape')
    last = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last == '<特效:震屏=背景>:力度=16,时长=24', last
    assert ev("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<fx:shake=background>:strength=16,dur=24'
    print('PASS 特效目标语法：<特效:震屏=背景> 中文/原文互译、仅背景标记、连续 Tab 补全', flush=True)


def test_xml_track_selection(page):
    """PR 工程 XML 可按轨道分组导出：后端过滤正确，导出弹窗提交勾选轨道，空选阻止。"""
    ev = page.evaluate
    rgl = '\n'.join([
        '<animation>:S1',
        '<bubble>:B1("","")',
        '<background>:BG_Street',
        '<BGM>:M',
        "[A]:第一句{'@/voice/v1.wav';*20}{SE1}",
    ])
    media = "\n".join([
        "BG_Street = Background(filepath='@/bg/street.png',pos=(0,0))",
        "S1 = Animation(filepath='@/sp/s1.png',pos=(50,0))",
        "B1 = Bubble(filepath='@/bb/pb.png',pos=(1450,40),mt_pos=(10,10))",
        "AAnim = Animation(filepath='@/sp/a.png',pos=(300,100))",
        "Bub = DynamicBubble(filepath='@/bb/dyn.png',pos=(100,800),mt_pos=(50,50),mt_end=(250,150))",
        "M = BGM(filepath='@/audio/bgm.mp3',loop=True)",
        "SE1 = Audio(filepath='@/audio/se.wav')",
    ])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\nA\tdefault\tAAnim\tBub\t\t0\t0"
    fresh(page, rgl=rgl, media=media, chars=chars)
    info = ev("""async()=>{
      const d=MW.S.doc;
      const all=await MW.api.exportDoc(d,'xml',false,false);
      const bg=await MW.api.exportDoc(d,'xml',false,false,['bg']);
      const bgm=await MW.api.exportDoc(d,'xml',false,false,['bgm']);
      const err=async(tracks)=>{try{await MW.api.exportDoc(d,'xml',false,false,tracks);return '';}
        catch(e){return String(e?.payload?.error?.code||e?.message||e);}};
      return {all:all.content,bg:bg.content,bgm:bgm.content,
        emptyErr:await err([]),unknownErr:await err(['bg','nope'])};
    }""")
    for needle in ['BG_clip_', 'AM_clip_', 'AmS1_clip_', 'Bb_clip_', 'Bb_tx_', 'BbS1_clip_',
                   'BGM_clip_', 'SE_clip_', 'Voice_clip_']:
        assert needle in info['all'], f'全选应包含轨道片段 {needle}'
    assert 'BG_clip_' in info['bg']
    for needle in ['AM_clip_', 'AmS1_clip_', 'Bb_clip_', 'Bb_tx_', 'BbS1_clip_', 'BGM_clip_', 'SE_clip_', 'Voice_clip_']:
        assert needle not in info['bg'], f'只选背景时不应出现 {needle}'
    assert '<track TL.SQTrackShy="0"' not in info['bg'] or info['bg'].count('<track TL.SQTrackShy="0"') == 1
    assert 'BGM_clip_' in info['bgm'] and 'SE_clip_' not in info['bgm'] and 'Voice_clip_' not in info['bgm']
    assert info['emptyErr'] == 'E_TRACKS', info['emptyErr']
    assert info['unknownErr'] == 'E_TRACKS', info['unknownErr']

    ev("()=>MW.Dialogs.openExport('xml')")
    page.wait_for_selector('#expXmlOpts:not([hidden])')
    opts = ev("""()=>({
      count:document.querySelectorAll('#expXmlOpts [data-exp-track]').length,
      allOn:[...document.querySelectorAll('#expXmlOpts [data-exp-track]')].every(x=>x.checked),
      keys:[...document.querySelectorAll('#expXmlOpts [data-exp-track]')].map(x=>x.dataset.expTrack),
      text:document.querySelector('#expXmlOpts').innerText
    })""")
    assert opts['count'] == 8 and opts['allOn'], opts
    assert opts['keys'] == ['bg', 'am', 'ams', 'bb', 'bb_tx', 'bgm', 'se', 'voice'], opts
    for label in ['背景轨', '动态立绘', '常驻立绘', '气泡底图', '气泡文字', 'BGM', '音效', '配音']:
        assert label in opts['text'], (label, opts['text'])

    ev("""()=>{
      window.__exp=[];
      window.__origExport=MW.api.exportDoc;
      MW.api.exportDoc=async(...args)=>{
        window.__exp.push(args.slice(0,5).map((x,i)=>i===0?'<doc>':x));
        return {filename:'test.xml',content:'<xmeml/>',mime:'application/xml; charset=utf-8',bytes:8};
      };
    }""")
    try:
        page.locator('#expXmlOpts [data-exp-track-act="none"]').click()
        assert not ev("[...document.querySelectorAll('#expXmlOpts [data-exp-track]')].some(x=>x.checked)")
        page.locator('#expRun').click(); page.wait_for_timeout(180)
        assert ev('window.__exp.length') == 0, '未勾选任何轨道时不应发起导出'
        assert ev("document.querySelector('#expProgress').hidden") is True
        page.locator('#expXmlOpts [data-exp-track="bg"]').check()
        page.locator('#expRun').click()
        page.wait_for_function('()=>window.__exp.length===1', timeout=5000)
        call = ev('window.__exp[0]')
        assert call[1] == 'xml' and call[4] == ['bg'], call
        ev("()=>MW.Dialogs.close()")
    finally:
        ev("()=>{if(window.__origExport)MW.api.exportDoc=window.__origExport;}")
    print('PASS PR 工程 XML 轨道选择：后端按轨道过滤 + 弹窗勾选/清空校验/只提交选中轨道', flush=True)


def test_sound_magician_audio_library(page):
    """媒体库底部按钮清理 + 音效魔术师入口/音频属性下拉 + 音效库节奏音 + 一路 Tab。"""
    import re
    ev = page.evaluate
    rgl = '\n'.join(['[A]:第一句。', '[A]:第二句。', '[A]:第三句。', ''])
    media = "\n".join([
        "A = Animation()",
        "KK_Clock = Audio(filepath='@/audio/kk.wav',volume=100)",
        "提示 = Audio(filepath='@/audio/tip.wav',volume=100)",
    ])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\nA\tdefault\tA\tNA\tNA\t0\t0"
    fresh(page, rgl=rgl, media=media, chars=chars)
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
    page.wait_for_selector('#rglInput:not([readonly])')

    # 立绘/气泡/字体/背景页：底部不再有“多选导入 / 删除 / 副本”，保留新建立绘等类型按钮
    for tab, kind, sample in [
        ('media-Animation', 'Animation', '立绘'),
        ('media-Bubble', 'Bubble', '气泡'),
        ('media-Text', 'Text', '字体'),
        ('media-Background', 'Background', '背景'),
    ]:
        ev("async(id)=>{MWEcho.open({id,kind:'media',type:id.slice(6)});}", tab)
        page.wait_for_timeout(80)
        foot = ev("""()=>({text:document.querySelector('#echoNormal footer.en-actions')?.innerText||'',
          buttons:[...document.querySelectorAll('#echoNormal footer.en-actions button')].map(b=>b.textContent.trim()),
          old:!!document.querySelector('#echoNormal footer.en-actions [data-batch-media],#echoNormal footer.en-actions [data-act=deleteMedia],#echoNormal footer.en-actions [data-act=dupMedia]')})""")
        assert not foot['old'], (tab, foot)
        assert '多选导入' not in foot['text'] and '删除' not in foot['text'] and '副本' not in foot['text'], (tab, foot)
        assert any(sample in b for b in foot['buttons']), (tab, foot)

    # 音频页：底部只留“音效魔术师”，删除旧按钮
    ev("MWEcho.open({id:'media-Audio',kind:'media',type:'Audio'})")
    page.wait_for_timeout(120)
    page.locator('#echoNormal .en-card').filter(has_text='KK_Clock').first.click()
    page.wait_for_timeout(120)
    foot = ev("""()=>({text:document.querySelector('#echoNormal footer.en-actions')?.innerText||'',
      buttons:[...document.querySelectorAll('#echoNormal footer.en-actions button')].map(b=>b.textContent.trim()),
      hasMagic:!!document.querySelector('#echoNormal footer.en-actions [data-act=openSoundStudio]'),
      old:!!document.querySelector('#echoNormal footer.en-actions [data-batch-media],#echoNormal footer.en-actions [data-newmedia],#echoNormal footer.en-actions [data-act=deleteMedia],#echoNormal footer.en-actions [data-act=dupMedia]')})""")
    assert foot['hasMagic'] and not foot['old'] and foot['buttons'] == ['音效魔术师'], foot

    # 音频属性：新增音效魔术师下拉与打开按钮
    props = ev("""()=>({mode:document.querySelector('#enProps [data-audio-magic=mode]')?.value||'',
      btn:!!document.querySelector('#enProps [data-act=openAudioMagic]'),
      text:document.querySelector('#enProps')?.innerText||''})""")
    assert props['mode'] == 'beat' and props['btn'], props
    assert '音效魔术师' in props['text'] and '定义为节奏音' in props['text'] and '作为音效魔术' in props['text'], props
    page.select_option('#enProps [data-audio-magic="mode"]', 'magic')
    page.wait_for_timeout(100)
    assert page.locator('#enProps [data-audio-magic="fx"]').is_visible()
    page.select_option('#enProps [data-audio-magic="fx"]', '牛头人')
    page.wait_for_timeout(80)

    # 打开音效魔术师：本段音频已作为节奏音预选，变声预设一并带进来
    page.click('#enProps [data-act="openAudioMagic"]')
    page.wait_for_selector('.sm-studio')
    sm = ev("""()=>({name:document.querySelector('#sm-name')?.value||'',
      mode:document.querySelector('#sm-mode')?.value||'', every:document.querySelector('#sm-every')?.value||'',
      first:document.querySelector('#sm-first')?.value||'', tune:!!document.querySelector('#sm-tune')?.open,
      fx:[...document.querySelectorAll('[data-sm-name]')].find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.smName||'',
      code:document.querySelector('#sm-code')?.textContent||'', note:document.querySelector('#sm-note')?.innerText||''})""")
    assert sm['name'] == 'KK_Clock' and sm['mode'] == '替换' and sm['every'] == '3' and sm['first'] == '3', sm
    assert sm['tune'] and sm['fx'] == '牛头人', sm
    assert 'KK_Clock' in sm['code'] and '牛头人' in sm['code'], sm
    page.click('#sm-apply'); idle(page)
    applied = ev("""()=>{const r=MW.SoundMagic.rules().get(3);return {rgl:MW.S.doc.rgl,
      beat:r?.beat?.name,fx:r?.fx?.name,asset:MW.SoundMagic.beatAssetName(r?.beat?.name)}}""")
    assert '节奏音=KK_Clock' in applied['rgl'] and '音效魔术=牛头人' in applied['rgl'], applied
    assert (applied['beat'], applied['fx'], applied['asset']) == ('KK_Clock', '牛头人', 'KK_Clock'), applied
    ev('MW.undo()'); idle(page)

    # 不加“音效/”前缀也能识别音效库素材，并进入节奏音候选与音效库一致
    lib = ev("""()=>{const m=MW.SoundMagic,p=m.parse('# 节奏音:KK_Clock 每=3 首=3 模式=替换'),
      seg=MW.segmentOfLine(2),tr=p?m.arrange(seg,[],{beat:p,ordinal:3}):[];
      return {ok:!!p,name:p?.name,names:m.beatNames(),asset:m.beatAssetName('KK_Clock'),
        track:tr.find(x=>x.magic)?.name||'',generated:tr.find(x=>x.magic)?m.generated(tr.find(x=>x.magic).magic):null,
        legacy:!!m.parse('# 节奏音:音效/KK_Clock')};}""")
    assert lib['ok'] and lib['name'] == 'KK_Clock' and lib['asset'] == 'KK_Clock' and lib['legacy'], lib
    assert 'KK_Clock' in lib['names'] and '提示' in lib['names'] and lib['track'] == 'KK_Clock' and lib['generated'] is False, lib

    # 剧本编辑器一路 Tab：节奏音 → 音效库素材 → 每= → 3 → 首= → 3 → 模式= → 替换
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
    page.wait_for_selector('#rglInput:not([readonly])')
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")

    def choose(text):
        page.wait_for_selector('#rglPopup:not([hidden])')
        btn = page.locator('#rglPopup button').filter(has_text=re.compile(r'^\s*' + re.escape(text) + r'\s*$')).first
        assert btn.count(), (text, page.locator('#rglPopup').inner_text())
        btn.click(); page.wait_for_timeout(90)

    page.keyboard.press('Tab'); choose('节奏音')
    page.keyboard.press('Tab'); choose('KK_Clock')
    page.keyboard.press('Tab'); choose('每=')
    page.keyboard.press('Tab'); choose('3')
    page.keyboard.press('Tab'); choose('首=')
    page.keyboard.press('Tab'); choose('3')
    page.keyboard.press('Tab'); choose('模式=')
    page.keyboard.press('Tab'); choose('替换')
    page.keyboard.press('Escape')
    last = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last == '<全局:节奏音=KK_Clock 每=3 首=3 模式=替换>', last
    print('PASS 音效魔术师：媒体库按钮清理 + 音频属性下拉/入口 + 音效库节奏音 + 一路 Tab', flush=True)


def run():
    with tempfile.TemporaryDirectory(prefix='fixes-', dir=TMP) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(12000)
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                test_avg_and_labels(page)
                test_pro_cards_and_theme(page)
                test_library_replace(page)
                test_timeline_selection_and_cut(page)
                test_video_split(page)
                test_superkey(page)
                test_script_interactions(page)
                test_viewport_stability(page)
                test_sound_magic(page)
                test_sound_headers(page)
                test_builtin_audio_and_normal_keys(page)
                test_default_diff_rename_guard(page)
                test_bgm_preview_alignment(page)
                test_follow_playback(page)
                test_avg_source_gap_drag_toolbar(page)
                test_sound_magician_audio_library(page)
                test_emprojects_save(page)
                test_episode_script_menu(page)
                test_complete_emprojects_bundle(page)
                test_fx_target_and_tab(page)
                test_xml_track_selection(page)
                test_interactive_slide_transition(page)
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
