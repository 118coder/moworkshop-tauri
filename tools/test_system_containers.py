# -*- coding: utf-8 -*-
"""本轮回归（隔离临时服务 / 临时工程 / 本机 Edge）。

覆盖：
1. 右键预览显示整句（逐字显示放完后的帧），「在舞台定位」跳到句首；
2. 互动模式开场规则（真机编译）：与无立绘者同句不触发，两人同场才开场，第三人补中座；
3. 系统容器（容器设置 → 系统容器）：互动面板（设置与预览、还原默认、写入剧本 / 写回、原地更新）、
   声音面板（全局变声的预设联动、节奏音）、效果目录里一直生效的画面滤镜（老电影）。
"""
import os, socket, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend

SERVER = default_server(ROOT)
FRONT = default_frontend(ROOT)

DIRECTIVE = '<interactive:turn3>:weaken=none'
MODESET = '<interactive:settings>:double'
W2W = '[柳在宽]:这一句话很长很长要在右键预览里完整显示出来<w2w=5>'
MIXED, ALONE, PAIR, THIRD = '[KP,柳在宽]:混合句', '[柳在宽]:独自一句', '[柳在宽,崔允]:两人同句', '[第三位]:第三人'


def append_before_end(page, lines):
    """把若干行插在 #e 之前，返回第一行落下后的行号（1 起）。"""
    first = page.evaluate("""()=>{
      const ta=document.querySelector('#rglInput'), rows=ta.value.split(String.fromCharCode(10));
      let i=rows.findIndex(l=>l.trim()==='#e'); if(i<0) i=rows.length;
      const off=rows.slice(0,i).join(String.fromCharCode(10)).length+(i?1:0);
      ta.focus(); ta.setSelectionRange(off,off);
      return i+1;
    }""")
    page.keyboard.insert_text('\n'.join(lines) + '\n')
    want = first + len(lines)
    page.wait_for_function("(n)=>MW.lines().length>=n && MW.getLine(n-1)===document.querySelector('#rglInput').value.split(String.fromCharCode(10))[n-2]",
                           arg=want)
    return first


def wait_segment(page, text):
    page.wait_for_function("(t)=>MW.S.tl && MW.S.tl.segments.some(s=>s.dialogue && s.dialogue.text===t)", arg=text)


def sprites_at(page, line):
    return page.evaluate("""(n)=>{
      const st=MW.stmtOfLine(n); const seg=st && MW.segAt(st.start);
      return ((seg && seg.scene && seg.scene.sprites)||[]).filter(s=>!s.persistent).map(s=>({
        name:s.name, primary:!!s.primary, role:s.interactive?s.interactive.role:null, side:s.interactive?s.interactive.side:null, x:Math.round(s.x)}));
    }""", line)


def open_rack(page):
    page.evaluate("async()=>{await MW.setMode('stage');}")
    page.evaluate("async()=>{await MW.Composer.enter();}")
    page.wait_for_selector('#cmRack .cr-side')
    page.wait_for_function("()=>!!MW.SystemPanels && !!MW.SystemPanels.get('catalog:fx.film')")


def add_system(page, name):
    page.locator('#cmRack .cr-side [data-cm="rackAdd:系统"]').click()
    try:
        page.wait_for_selector('#crGrid .cr-picker', timeout=6000)
    except Exception:
        info = page.evaluate("()=>({grid:(document.querySelector('#crGrid')?.innerHTML||'').slice(0,260),page:document.body.dataset.cmPage,modal:document.querySelector('#modalRoot')?.className||''})")
        print('DEBUG add_system 失败:', name, info)
        raise
    page.locator('#crGrid .cr-picker-list button').filter(has_text=name).first.click()
    page.wait_for_selector('#crDetails [data-sys-line]')


def sys_text(page, selector):
    return page.locator(selector).text_content() or ''


def write_and_wait(page, line, needle=None):
    """点「写入剧本 / 写回第 N 行」，等到剧本行与面板状态都落定（写入内部要等一次编译）。"""
    page.locator('#crDetails [data-cm^="sysWrite:"]').click()
    if needle:
        page.wait_for_function("([n,t])=>String(MW.getLine(n)).includes(t)", arg=[line, needle])
    page.wait_for_function(r"""()=>{
      const b=document.querySelector('#crDetails [data-cm^="sysWrite:"]');
      return !!b && /写回第 \d+ 行/.test(b.textContent||'') && !!document.querySelector('#crDetails .cr-sys-line');
    }""")


def test_home(browser, url):
    """首页最近项目按工程归并：同一个 .rgpj 的各个剧集、它的本地存档副本都只占一行。"""
    page = browser.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.goto(url, wait_until='networkidle')
    page.wait_for_selector('#recentList')
    out = page.evaluate("""()=>{
      const H=MW.Home, p='D:/跑团/札幌/札幌/札幌.rgpj';
      H.remember({path:p, episode:'第一期', title:'札幌'});
      H.remember({name:H.slotName('札幌',p,'第一期'), title:H.slotName('札幌',p,'第一期')});
      const afterFirst=H.rows().map(r=>[r.kind,r.title,r.episode||'']);
      H.remember({name:H.slotName('札幌',p,'第二期'), title:H.slotName('札幌',p,'第二期')});
      H.remember({path:'D:/other/另一个工程.rgpj', title:'另一个工程'});
      H.remember({name:'空白工程', title:'空白工程'});
      H.remember({name:'本地·第一期·abc123', title:'本地·第一期·abc123'});
      H.remember({name:'本地·第二期·def456', title:'本地·第二期·def456'});
      const rows=H.rows().map(r=>({kind:r.kind,title:r.title,episode:r.episode||'',name:r.name||'',path:r.path||''}));
      const slot=H.slotParts(H.slotName('札幌',p,'第三期'));
      return {afterFirst, rows, slot, slotMatches:H.slotName('札幌',p,'第三期')===H.slotName('札幌',p,'第三期')};
    }""")
    assert out['afterFirst'] == [['rgpj', '札幌', '第一期']], out['afterFirst']
    titles = [r['title'] for r in out['rows']]
    # remember 每记一条都放到最前：最后用的「本地」在前，然后是空白工程、另一个工程；札幌并入了后来打开的第二期存档
    assert titles == ['本地', '空白工程', '另一个工程', '札幌'], out['rows']
    assert len(out['rows']) == 4, out['rows']
    z = out['rows'][3]
    assert z['kind'] == 'rgpj' and z['episode'] == '第二期' and z['path'].endswith('札幌.rgpj'), z
    assert out['slot'] == {'base': '札幌', 'episode': '第三期'}, out['slot']
    # 页面上也按归并后的行来画（清除历史后重新走一遍 show 会用服务端项目再过滤，这里只看绘制格式）
    page.evaluate("()=>{document.querySelector('#clearRecent').click();}")
    page.wait_for_function("()=>/暂无最近项目/.test(document.querySelector('#recentList').textContent||'')")
    page.close()
    assert not errors, errors
    print('PASS 首页最近项目按工程归并：剧集与本地副本不重复占行')


def test(page, url):
    errors = []
    page.on('pageerror', lambda exc: (errors.append(str(exc)), print('PAGEERROR', exc)))
    page.set_default_timeout(9000)

    page.goto(url + '?mode=pro', wait_until='networkidle')
    page.wait_for_selector('#coordsBtn')
    page.evaluate("()=>{try{MW.Dialogs.close();}catch{};try{MW.Atelier?.finish?.()}catch{}}")
    page.evaluate("MW.CommandZh.setLanguage('zh-CN')")
    page.evaluate("async()=>{await MW.setMode('normal');}")
    page.evaluate("async()=>{await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput:not([readonly])')
    page.locator('#rglInput').click()
    page.keyboard.press('Control+End')

    # 示例工程只有柳在宽、崔允带立绘；补一个复用现有立绘媒体的第三角色，用来验证三人座位。
    page.evaluate("""()=>{
      const d=MW.S.doc; d.chars=d.chars.replace(/\\r/g,'');
      if(!/^第三位\\t/m.test(d.chars))d.chars+='\\n第三位\\tdefault\\tcui\\tbubble_right\\tNA\\t210\\t0\\t第三位\\tNA';
      MW.scheduleCompile();
    }""")
    page.wait_for_function("()=>MW.S.summary && (MW.S.summary.characters||[]).some(c=>c.name==='第三位')")

    # 同场双席制是新的多座位模式；默认是同场单席制（老互动模式），这里显式切到双席制再验证开场规则。
    append_before_end(page, [MODESET])
    page.wait_for_function("()=>MW.S.tl && MW.S.tl.segments.some(s=>s.raw.includes('interactive:settings'))")
    first = append_before_end(page, [DIRECTIVE, W2W, MIXED, ALONE, PAIR, THIRD])
    l_dir, l_w2w, l_mix, l_alone, l_pair, l_third = range(first, first + 6)
    wait_segment(page, '混合句')
    wait_segment(page, '这一句话很长很长要在右键预览里完整显示出来')
    wait_segment(page, '两人同句')
    wait_segment(page, '第三人')

    # ---- 1. 右键预览：取整句显示完的那一帧；跳转去句首 ----
    info = page.evaluate("""(n)=>{
      const i=MW.Stage.resolveLineFrame(n), seg=MW.segAt(i.start);
      const b=(seg && seg.scene && seg.scene.bubbles || []).find(x=>!x.persistent) || {};
      const chars=b.text?Array.from(MW.plain(b.text)).length:0, step=Math.max(1,(b.effectFrames==null?5:b.effectFrames)||5);
      const full=(b.startFrame==null?i.start:b.startFrame)+(b.effectDelay||0)+Math.max(1,chars)*step;
      return {frame:i.frame, start:i.start, exact:i.exact, effect:b.effect||'', chars, full, segEnd:seg.stmtEnd==null?seg.end:seg.stmtEnd};
    }""", l_w2w)
    assert info['exact'] is True and info['effect'].startswith('w2w'), info
    assert info['chars'] >= 15, info
    assert info['frame'] >= info['full'] - 1e-6, f"预览帧 {info['frame']} 应在逐字放完（{info['full']}）之后"
    assert info['frame'] <= info['segEnd'], info
    assert info['frame'] > info['start'], '逐字未放完前不应停在句首帧'

    page.locator(f'#rglGutter .ln[data-line="{l_w2w}"]').click(button='right')
    page.wait_for_selector('#rglLinePreview:not([hidden])')
    meta = page.locator('#rglLinePreview .lp-meta').text_content() or ''
    assert '整句预览帧' in meta and '句首帧' in meta, meta
    assert str(round(info['frame'])) in meta and str(round(info['start'])) in meta, meta
    # 画布确实画了这一帧（不是空白）
    painted = page.evaluate("""()=>{const c=document.querySelector('#rglLinePreview canvas.lp-canvas');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n;}""")
    assert painted > 1000, painted
    page.locator('#rglLinePreview [data-lp="stage"]').click()
    page.wait_for_function("()=>MW.S.mode==='pro'")
    page.wait_for_timeout(150)
    assert page.evaluate("document.querySelector('#rglLinePreview').hidden")
    now = page.evaluate("MW.S.time")
    assert abs(now - round(info['start'])) <= 1, f"在舞台定位应落在句首 {info['start']}，实际 {now}"
    print(f'PASS 右键预览整句帧 {round(info["frame"])}（逐字 {info["chars"]} 字放完）→ 定位句首帧 {round(info["start"])}')

    # ---- 2. 双席制新开场规则：无图角色屏蔽；单个有立绘角色也能开场并保留原位置；第二位入座，第三人补中座 ----
    w2w = sprites_at(page, l_w2w)
    assert [(s['name'], s['role']) for s in w2w] == [('柳在宽', 'active')], f'单个有立绘角色也应开场：{w2w}'
    assert abs(w2w[0]['x'] - 438) <= 1, f'第一位应保留普通模式预设位置 438，不该被拉到 460：{w2w}'
    mix = sprites_at(page, l_mix)
    assert [(s['name'], s['role']) for s in mix] == [('柳在宽', 'active')], f'旁白无立绘被屏蔽，不占座也不影响柳在宽：{mix}'
    assert mix[0]['side'] == 'left', mix
    alone = sprites_at(page, l_alone)
    assert [(s['name'], s['role']) for s in alone] == [('柳在宽', 'active')], f'独自一句仍保持第一席：{alone}'
    pair = sprites_at(page, l_pair)
    by = {s['name']: s for s in pair}
    assert set(by) == {'柳在宽', '崔允'} and len(pair) == 2, pair
    assert by['柳在宽']['role'] == 'active' and by['柳在宽']['primary'] and by['柳在宽']['side'] == 'left', by
    assert abs(by['柳在宽']['x'] - 438) <= 1, f'已入座的第一席再开口仍在原位置：{by}'
    assert by['崔允']['role'] == 'inactive' and not by['崔允']['primary'] and by['崔允']['side'] == 'right', by
    third = sprites_at(page, l_third)
    bt = {s['name']: s for s in third}
    assert set(bt) == {'柳在宽', '崔允', '第三位'} and len(third) == 3, third
    assert bt['第三位']['role'] == 'active' and bt['第三位']['side'] == 'center', bt
    assert bt['柳在宽']['role'] == 'inactive' and bt['柳在宽']['side'] == 'left' and abs(bt['柳在宽']['x'] - 438) <= 1, bt
    assert bt['崔允']['role'] == 'inactive' and bt['崔允']['side'] == 'right', bt
    print('PASS 双席制新规则：无图角色屏蔽、单人开场保留原位、第二位入座、第三人补中座')

    # ---- 3. 系统容器：互动面板 ----
    open_rack(page)
    side_types = page.locator('#cmRack .cr-side [data-cm^="rackGroup:"]').all_text_contents()
    assert any('系统容器' in t for t in side_types), side_types
    assert page.locator('#cmRack .cr-side [data-cm="rackAdd:系统"]').count() == 1

    page.locator('#cmRack .cr-side [data-cm="rackAdd:系统"]').click()
    page.wait_for_selector('#crGrid .cr-picker')
    groups = page.locator('#crGrid .cr-picker section>b').all_text_contents()
    assert any('互动' in g for g in groups) and any('声音' in g for g in groups) and any('画面滤镜' in g for g in groups), groups
    picks = page.locator('#crGrid .cr-picker-list button').all_text_contents()
    for want in ['互动席位制', '主角模式设置与预览', '双人交替设置与预览', '三人交替设置与预览', '四人交替设置与预览', '五人交替设置与预览']:
        assert any(want in t for t in picks), (want, picks[:12])
    page.locator('#crGrid .cr-picker-list button').filter(has_text='三人交替设置与预览').click()
    page.wait_for_selector('#crDetails [data-sys-canvas]')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:三人交替>:开'")
    assert sys_text(page, '#crDetails [data-sys-state]') == '系统默认值'
    assert page.locator('#crDetails .cr-sys-reset').is_disabled()
    # 面板排版：分区结构 + 宽下拉框不再缩成一小条
    assert page.locator('#crDetails .cr-sys-section').count() >= 3
    assert page.locator('#crDetails .cr-sys-name input').count() == 1
    sel_wh = page.evaluate("()=>{const e=document.querySelector('#crDetails [data-sys=\"major\"]');if(!e)return null;const r=e.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height)};}")
    if sel_wh:
        assert sel_wh['w'] > 120 and sel_wh['h'] >= 30, sel_wh
    # 示意预览在跑：几帧后画布不是空的
    page.wait_for_function("""()=>{const c=document.querySelector('#crDetails [data-sys-canvas]');if(!c)return false;const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=400)if(d[i]+d[i+1]+d[i+2]>30)n++;return n>40;}""")
    anchors = page.evaluate("()=>[0,1,2].map(i=>Math.round(MW.InteractivePreview.anchor(i,3,'left')))")
    assert anchors == [460, 960, 1460], anchors
    assert page.evaluate("()=>[0,1,2].map(i=>MW.InteractivePreview.sign(i,3,'left'))") == [-1, 0, 1]

    page.select_option('#crDetails [data-sys="weaken"]', 'blur')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent.startsWith('已调整 1 项')")
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:三人交替:设置>:弱化=模糊'")
    assert not page.locator('#crDetails .cr-sys-reset').is_disabled()
    page.fill('#crDetails [data-sys="back"]', '60')
    page.locator('#crDetails [data-sys="back"]').blur()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent.startsWith('已调整 2 项')")
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:三人交替:设置>:弱化=模糊,后退距离=60'")

    page.locator('#crDetails .cr-sys-reset').click()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent==='系统默认值'")
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:三人交替>:开'")
    assert page.locator('#crDetails .cr-sys-reset').is_disabled()
    assert page.input_value('#crDetails [data-sys="weaken"]') == 'dim'
    assert page.input_value('#crDetails [data-sys="back"]') == '45'
    print('PASS 互动系统容器：三人交替面板、示意预览、系统默认值、改动 → 还原默认')

    # 写入剧本 → 写回同一行（原地替换）
    page.select_option('#crDetails [data-sys="weaken"]', 'blur')
    page.wait_for_timeout(80)
    page.select_option('#crDetails [data-sys="major"]', 'right')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:三人交替:设置>:首位站位=右,弱化=模糊'")
    target = l_third + 2
    page.evaluate("(n)=>MW.selectLine(n,{seek:false})", target)
    before = page.evaluate("MW.lines().length")
    write_and_wait(page, target + 1)
    assert page.evaluate("MW.getLine(%d)==='<interactive:turn3:settings>:major=right,weaken=blur'" % (target + 1))
    assert page.evaluate("MW.lines().length") == before + 1, '写入应新插入一行'
    assert page.locator('#cmRack .cr-card').filter(has_text='三人交替设置与预览').count() == 1, '自动绑定不应重复出一张卡'
    # 原地写回
    page.fill('#crDetails [data-sys="rate"]', '45')
    page.locator('#crDetails [data-sys="rate"]').blur()
    page.wait_for_timeout(150)
    write_and_wait(page, target + 1)
    assert page.evaluate("MW.getLine(%d)==='<interactive:turn3:settings>:major=right,weaken=blur,rate=45'" % (target + 1))
    assert page.evaluate("MW.lines().length") == before + 1, '写回应原地替换，不新增行'
    page.wait_for_function("(n)=>MW.S.tl && MW.S.tl.segments.some(s=>s.line===n && s.frames>0)", arg=target + 1)
    bad = page.evaluate("(n)=>(MW.S.diags.errors||[]).concat(MW.S.diags.warnings||[]).filter(e=>e.line===n).map(e=>e.code||e.message)", target + 1)
    assert not bad, f'写入的互动指令不应有诊断：{bad}'
    print('PASS 互动系统容器：写入剧本、自动绑定、写回原地替换，编译无诊断')

    # 选中剧本里已有的互动指令行（l_dir 是 <interactive:turn3>:weaken=none）→ 自动带出一张「来自剧本」的卡，参数与该行一致
    page.evaluate("(n)=>MW.selectLine(n,{seek:false})", l_dir)
    page.evaluate("async()=>{await MW.Composer.run('rackGroup:系统');}")
    page.wait_for_function("()=>[...document.querySelectorAll('#cmRack .cr-card')].some(c=>c.textContent.includes('来自剧本'))")
    cards = page.locator('#cmRack .cr-card').all_text_contents()
    assert sum('三人交替设置与预览' in c for c in cards) == 2, cards   # 手动添加的那张 + 选中指令行自动带出的那张
    auto = page.locator('#cmRack .cr-card').filter(has_text='来自剧本').first
    assert '三人交替设置与预览' in auto.text_content() and '已调整' in auto.text_content(), auto.text_content()
    auto.locator('button').first.click()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent.startsWith('已调整 1 项')")
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:三人交替:设置>:弱化=保持'")
    # 选回普通台词行：自动带出的那张收起
    page.evaluate("(n)=>MW.selectLine(n,{seek:false})", l_alone)
    page.evaluate("async()=>{await MW.Composer.run('rackGroup:系统');}")
    page.wait_for_function("()=>![...document.querySelectorAll('#cmRack .cr-card')].some(c=>c.textContent.includes('来自剧本'))")
    assert sum('三人交替设置与预览' in c for c in page.locator('#cmRack .cr-card').all_text_contents()) == 1
    print('PASS 选中系统指令行自动带出面板（参数随行），选回台词后收起')

    # ---- 3b. 自定义附加指令：系统参数优先、同名附加项被忽略、还原默认保留 ----
    add_system(page, '双人交替设置与预览')
    page.wait_for_selector('#crDetails [data-sys-extra]')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:双人交替>:开'")
    page.fill('#crDetails [data-sys-extra]', 'custom=1,major=left,首位站位=左')
    page.locator('#crDetails [data-sys-extra]').blur()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:双人交替:设置>:custom=1'")
    assert '自定义附加' in sys_text(page, '#crDetails [data-sys-state]')
    page.select_option('#crDetails [data-sys="major"]', 'right')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:双人交替:设置>:首位站位=右,custom=1'")
    page.select_option('#crDetails [data-sys="weaken"]', 'blur')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:双人交替:设置>:首位站位=右,弱化=模糊,custom=1'")
    page.locator('#crDetails .cr-sys-reset').click()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:双人交替:设置>:custom=1'")
    assert page.input_value('#crDetails [data-sys-extra]') == 'custom=1,major=left,首位站位=左', '还原默认不应清掉附加指令'
    print('PASS 系统容器自定义附加指令：系统参数优先、同名附加忽略、还原默认保留')

    # ---- 4. 声音：全局变声（预设联动）、节奏音 ----
    add_system(page, '全局变声')
    page.wait_for_selector('#crDetails [data-sys="mix"]')
    assert page.input_value('#crDetails [data-sys="mix"]') == '90' and page.input_value('#crDetails [data-sys="echo"]') == '8'
    assert sys_text(page, '#crDetails [data-sys-state]') == '系统默认值'
    page.select_option('#crDetails [data-sys="name"]', '空灵呼唤')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys=\"mix\"]').value==='82' && document.querySelector('#crDetails [data-sys=\"echo\"]').value==='60'")
    assert page.input_value('#crDetails [data-sys="pitch"]') == '3'
    assert sys_text(page, '#crDetails [data-sys-state]') == '系统默认值', '切预设带入的就是该预设的系统值'
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent.includes('空灵呼唤')")
    page.fill('#crDetails [data-sys="mix"]', '50')
    page.locator('#crDetails [data-sys="mix"]').blur()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent.startsWith('已调整 1 项')")
    page.locator('#crDetails .cr-sys-reset').click()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent==='系统默认值'")
    assert page.input_value('#crDetails [data-sys="mix"]') == '82', '还原默认应回到空灵呼唤自带的 82'
    page.evaluate("(n)=>MW.selectLine(n,{seek:false})", target)
    write_and_wait(page, target + 1, '音效魔术=空灵呼唤')
    assert page.evaluate("MW.lines().length") == before + 2

    add_system(page, '节奏音')
    page.wait_for_selector('#crDetails [data-sys="every"]')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent.includes('节奏音=哒哒哒')")
    assert page.input_value('#crDetails [data-sys="gap"]') == '102' and page.input_value('#crDetails [data-sys="volume"]') == '62'
    assert sys_text(page, '#crDetails [data-sys-state]') == '系统默认值'
    page.fill('#crDetails [data-sys="every"]', '3')
    page.locator('#crDetails [data-sys="every"]').blur()
    page.wait_for_timeout(120)
    assert page.input_value('#crDetails [data-sys="first"]') == '3', '首次不大于每几句'
    page.locator('#crDetails .cr-sys-reset').click()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent==='系统默认值'")
    assert page.input_value('#crDetails [data-sys="every"]') == '1'
    print('PASS 声音系统容器：全局变声预设联动与还原、节奏音、写入剧本')

    # ---- 5. 效果目录里一直生效的画面滤镜自动生成面板 ----
    add_system(page, '老电影')
    page.wait_for_selector('#crDetails [data-sys="amount"]')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent.includes('老电影')")
    line = sys_text(page, '#crDetails [data-sys-line]')
    assert line == '<特效:老电影>:强度=(0.7,0.7)', line   # 统一特效命名语法（全默认值也按主值元组输出）
    assert page.input_value('#crDetails [data-sys="amount"]') == '0.7'
    page.fill('#crDetails [data-sys="grain"]', '0.9')
    page.locator('#crDetails [data-sys="grain"]').blur()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent.startsWith('已调整 1 项')")
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent.includes('颗粒=0.9')")
    page.locator('#crDetails .cr-sys-reset').click()
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-state]').textContent==='系统默认值'")
    assert page.input_value('#crDetails [data-sys="grain"]') == '0.6'
    page.evaluate("(n)=>MW.selectLine(n,{seek:false})", target + 1)
    write_and_wait(page, target + 2, '<fx:fx.film>:amount=(0.7,0.7)')
    print('PASS 目录自动面板：老电影参数、还原默认、写入剧本')

    # ---- 6. 互动席位制面板：同场单席制（默认）/ 同场双席制 ----
    add_system(page, '互动席位制')
    page.wait_for_selector('#crDetails [data-sys="system"]')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:设置>:同场单席制'")
    assert page.input_value('#crDetails [data-sys="system"]') == 'single'
    page.select_option('#crDetails [data-sys="system"]', 'double')
    page.wait_for_function("()=>document.querySelector('#crDetails [data-sys-line]').textContent==='<互动:设置>:同场双席制'")
    assert page.evaluate("()=>MW.SystemPanels.changedKeys(MW.SystemPanels.get('interactive.settings'),{system:'double'}).join(',')") == 'system'
    print('PASS 互动席位制面板：默认同场单席制、可切同场双席制')

    assert not errors, f'页面脚本报错：{errors}'
    print('全部通过')


if __name__ == '__main__':
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    url = f'http://127.0.0.1:{port}/'
    with tempfile.TemporaryDirectory(prefix='sysc-', dir=TMP) as projects:
        proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                                cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        try:
            for _ in range(120):
                try:
                    with urlopen(url, timeout=1):
                        break
                except OSError:
                    time.sleep(.1)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                test_home(browser, url)
                test(browser.new_page(viewport={'width': 1440, 'height': 900}), url)
                browser.close()
        finally:
            proc.terminate()
            proc.wait(timeout=8)
