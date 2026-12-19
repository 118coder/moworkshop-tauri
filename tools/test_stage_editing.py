"""专业画布编辑能力：坐标可视化 / 构图检查 / 智能吸附 / 多选组合变换 / 图层锁定 / 副屏工作区。
只操作隔离的临时工程；断言检查器不改原坐标，拖动与变换只在用户主动操作后写回。"""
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
OUT = Path(os.environ['MW_TEST_OUT']) if os.getenv('MW_TEST_OUT') else None
if OUT: OUT.mkdir(parents=True, exist_ok=True)


def shot(page, name):
    if OUT: page.screenshot(path=str(OUT / name))


def stage_xy(page, sx, sy):
    r = page.locator('#stageCanvas').bounding_box()
    return r['x'] + sx / 1920 * r['width'], r['y'] + sy / 1080 * r['height']


def idle(page):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
    page.wait_for_timeout(220)


def setup(page):
    page.evaluate(r'''async()=>{
      const {doc}=await MW.api.sample();
      await MW.replaceProject(async()=>({doc}));
      return true;
    }''')
    page.evaluate(r'''async()=>{
      const doc=MW.S.doc;
      doc.media += `
测试字号 = RichText(fontsize=30,line_limit=47,color=(36,41,47,255))
测试框 = Bubble(filepath='empty',Main_Text=$测试字号,pos=(139,695),mt_pos=(147,114),line_distance=1.75,line_num_est=4)
溢字号 = RichText(fontsize=40,line_limit=12,color=(0,0,0,255))
溢出框 = Bubble(filepath='empty',Main_Text=$溢字号,pos=(0,0),mt_pos=(20,20),line_distance=1.5,line_num_est=4)
角色甲 = Animation(filepath='empty',pos=(158,195),scale=0.38)
角色丁 = Animation(filepath='empty',pos=(900,400),scale=0.38)
角色丙 = Animation(filepath='empty',pos=(300,300),scale=0.38)
角色小 = Animation(filepath='empty',pos=(500,300),scale=0.01)
角色外 = Animation(filepath='empty',pos=(2100,400),scale=0.38)
`;
      doc.chars='Name\tSubtype\tAnimation\tBubble\n甲\tdefault\t角色甲\t测试框\n乙\tdefault\t角色丁\t测试框\n丙\tdefault\t角色丙\t溢出框\n小\tdefault\t角色小\t测试框\n外\tdefault\t角色外\t测试框';
      doc.rgl=[
        '<background>:white',
        '[甲,乙]:雪落在旧宅的屋脊上，像有人在外头轻轻叩门。',
        '[丙]:'+'字'.repeat(13)+'[#]第二行',
        '[小]:太小了',
        '[外]:在画面外面',
        '<bubble>:测试框("","常驻")',
      ].join('\n');
      await MW.compileNow();
      MW.S.view.quality='full'; MW.setStageZoom(1);
    }''')
    idle(page)
    # 找到关键行
    info = page.evaluate(r'''()=>{
      const lines=MW.S.doc.rgl.split('\n');
      const segs=MW.S.tl.segments.filter(s=>s.frames>0);
      const find=(txt)=>segs.find(s=>s.dialogue&&String(s.dialogue.text||'').includes(txt));
      const s2=find('雪落'), s3=find('字字'), s4=find('太小'), s5=find('画面外面');
      const s6=segs.find(s=>s.line===6)||segs.find(s=>s.line===6);
      return {lines, segLines:segs.map(s=>[s.line,s.start,s.end,s.dialogue?String(s.dialogue.text).slice(0,10):'']),
        l2:s2&&s2.line,l3:s3&&s3.line,l4:s4&&s4.line,l5:s5&&s5.line,l6:6};
    }''')
    return info


def goto_line(page, line, offset=2):
    page.evaluate('([line,off])=>{MW.selectLine(line,{seek:true}); const s=MW.segAt(MW.S.time); if(s) MW.seekFrame(s.start+Math.min(off,Math.max(0,s.frames-1)));}', [line, offset])
    idle(page)


def run(page, url):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(9000)
    page.goto(url + '?mode=pro&shot=stageedit', wait_until='networkidle')
    page.wait_for_selector('#coordsBtn')
    info = setup(page)
    print('lines:', info['segLines'], flush=True)
    l2, l3, l4, l5, l6 = info['l2'], info['l3'], info['l4'], info['l5'], info['l6']
    assert all([l2, l3, l4, l5]), info

    # ---------- 1. 坐标可视化 ----------
    goto_line(page, l2)
    base_media = page.evaluate('MW.S.doc.media')
    before_hash = page.evaluate(r'''()=>{const c=document.createElement('canvas');c.width=480;c.height=270;MW.Stage.renderFrame(c,MW.S.time);const d=c.getContext('2d').getImageData(0,0,480,270).data;let h=0;for(let i=0;i<d.length;i+=997)h=(h*31+d[i])>>>0;return h;}''')
    snap = page.evaluate('MW.StagePro.snapshot()')
    assert snap['issues'] == [], snap['issues']
    sprites = [o for o in snap['objects'] if o['kind'] == 'sprite']
    assert len(sprites) == 2, sprites
    a = next(o for o in sprites if o['name'] == '甲')
    # 点击选中立绘
    bx, by = stage_xy(page, a['box']['x'] + a['box']['w'] / 2, a['box']['y'] + a['box']['h'] / 2)
    page.mouse.click(bx, by)
    idle(page)
    snap1 = page.evaluate('MW.StagePro.snapshot()')
    assert snap1['selection'] and snap1['selection'][0].startswith('sprite:甲'), snap1['selection']
    assert page.locator('#stageGeoCard').is_visible()
    card_text = page.locator('#stageGeoCard').inner_text()
    assert '原稿锚点' in card_text and '(158, 195)' in card_text and '实际边界' in card_text, card_text
    assert '缩放 0.38' in card_text, card_text
    tag_texts = page.locator('#stageProOverlay .sp-tag').all_inner_texts()
    assert any('锚点 (158, 195)' in t for t in tag_texts), tag_texts
    assert any(t.startswith('边界 ') for t in tag_texts), tag_texts
    assert page.locator('#stageProOverlay .sp-bounds.selected').count() == 1
    assert page.locator('#stageProOverlay .sp-anchor').count() >= 1
    shot(page, '坐标可视化-立绘.png')
    # 选中的立绘没有改动文档
    assert page.evaluate('MW.S.doc.media') == base_media
    after_hash = page.evaluate(r'''()=>{const c=document.createElement('canvas');c.width=480;c.height=270;MW.Stage.renderFrame(c,MW.S.time);const d=c.getContext('2d').getImageData(0,0,480,270).data;let h=0;for(let i=0;i<d.length;i+=997)h=(h*31+d[i])>>>0;return h;}''')
    assert before_hash == after_hash, (before_hash, after_hash)

    # 取消选择，点选气泡查看文字区域
    page.evaluate('MW.StagePro.clearSelection()')
    idle(page)
    bx, by = stage_xy(page, 400, 720)
    page.mouse.click(bx, by)
    idle(page)
    snap2 = page.evaluate('MW.StagePro.snapshot()')
    bub = next((o for o in snap2['objects'] if o['kind'] == 'bubble' and o['key'] in snap2['selection']), None)
    assert bub and bub['text'], (snap2['selection'], [o['kind'] for o in snap2['objects']])
    t = bub['text']
    assert abs(t['x'] - 286) < 0.6 and abs(t['y'] - 809) < 0.6, t
    assert abs(t['w'] - 21 * 30) < 1.5, t  # 21 个字符 × 30px
    assert page.locator('#stageProOverlay .sp-text').count() == 1
    ttext = page.locator('#stageGeoCard').inner_text()
    assert '文字区域' in ttext and '原稿锚点' in ttext and '(139, 695)' in ttext, ttext
    shot(page, '坐标可视化-气泡文字区.png')
    assert page.evaluate('MW.S.doc.media') == base_media
    page.evaluate('MW.StagePro.clearSelection()')

    # ---------- 2. 构图检查器（只读） ----------
    goto_line(page, l3)
    snap3 = page.evaluate('MW.StagePro.snapshot()')
    kinds3 = [(i['kind'], i['severity'], i['title']) for i in snap3['issues']]
    assert ('text', 'error', '文字溢出') in kinds3, kinds3
    overflow_issue = next(i for i in snap3['issues'] if i['kind'] == 'text')
    # 打开构图检查面板并点击问题条目选中
    page.locator('#inspectBtn').click()
    page.wait_for_selector('#stageIssuePanel:not([hidden])')
    assert '文字溢出' in page.locator('#stageIssuePanel').inner_text()
    assert '只提示' in page.locator('#stageIssuePanel').inner_text()
    page.locator('#stageIssuePanel [data-sp-issue]').first.click()
    idle(page)
    assert page.evaluate('MW.StagePro.snapshot().selection').__len__() == 1
    assert '文字溢出' in page.locator('#stageGeoCard').inner_text()
    shot(page, '构图检查-文字溢出.png')
    # 检查器没有改任何媒体坐标
    assert page.evaluate('MW.S.doc.media') == base_media
    # 文字溢出的坐标仍是用户写的 (0,0) 与 mt_pos=(20,20)
    assert '(0, 0)' in page.locator('#stageGeoCard').inner_text()

    goto_line(page, l4)
    snap4 = page.evaluate('MW.StagePro.snapshot()')
    assert any(i['kind'] == 'scale' and i['severity'] == 'error' and i['title'] == '异常缩放' for i in snap4['issues']), snap4['issues']
    assert page.locator('#inspectCount').is_visible()
    goto_line(page, l5)
    snap5 = page.evaluate('MW.StagePro.snapshot()')
    assert any(i['kind'] == 'out' and i['title'] == '素材越界' for i in snap5['issues']), snap5['issues']
    # 构图检查开启时，问题对象在画面上有标记
    page.evaluate('MW.StagePro.clearSelection()')
    idle(page)
    assert page.locator('#stageProOverlay .sp-issue-outline').count() >= 1
    assert page.locator('#stageProOverlay .sp-tag.bad').count() >= 1
    shot(page, '构图检查-越界与缩放.png')
    # 关闭画面标记后标记消失，勾选后恢复；检查器始终不改坐标
    page.locator('#stageIssuePanel [data-sp-act="inspect-view"]').uncheck(); idle(page)
    assert page.locator('#stageProOverlay .sp-issue-outline').count() == 0
    page.locator('#stageIssuePanel [data-sp-act="inspect-view"]').check(); idle(page)
    assert page.locator('#stageProOverlay .sp-issue-outline').count() >= 1
    assert page.evaluate('MW.S.doc.media') == base_media
    page.locator('#inspectBtn').click()
    assert not page.locator('#stageIssuePanel').is_visible()

    # ---------- 3. 智能吸附 ----------
    goto_line(page, l2)
    page.evaluate('MW.StagePro.clearSelection()')
    idle(page)
    snap = page.evaluate('MW.StagePro.snapshot()')
    a = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    ab = a['box']
    # 目标：把立绘中心拖到画布水平中心 960 附近（偏移 +5 逻辑像素，应吸附到 960）
    want_center = 966
    dx_stage = want_center - (ab['x'] + ab['w'] / 2)
    r = page.locator('#stageCanvas').bounding_box()
    px_per = r['width'] / 1920
    sx, sy = stage_xy(page, ab['x'] + ab['w'] / 2, ab['y'] + ab['h'] / 2)
    page.mouse.move(sx, sy); page.mouse.down()
    page.mouse.move(sx + dx_stage * px_per, sy, steps=8)
    mid = page.evaluate('MW.StagePro.snapshot()')
    assert mid['guides'] and mid['guides']['x'] and abs(mid['guides']['x'][0]['pos'] - 960) < 1.5, mid['guides']
    assert page.locator('#stageProOverlay .sp-guide').count() >= 1
    shot(page, '智能吸附-参考线.png')
    page.mouse.up()
    idle(page)
    snap_after = page.evaluate('MW.StagePro.snapshot()')
    a2 = next(o for o in snap_after['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    center2 = a2['box']['x'] + a2['box']['w'] / 2
    assert abs(center2 - 960) < 1.2, (center2, a2['box'])
    media_after = page.evaluate('MW.S.doc.media')
    assert media_after != base_media
    # 写回的只是位置，没有附加其他坐标改动
    pos_a = page.evaluate("()=>{const m=MW.S.doc.media.match(/角色甲\\s*=[^\\n]*/)[0];return m}")
    assert 'scale=0.38' in pos_a, pos_a

    # Alt 临时关闭吸附：应保持在拖动目标位置（中心≈966）而不是 960
    page.evaluate('MW.StagePro.clearSelection()')
    idle(page)
    snap = page.evaluate('MW.StagePro.snapshot()')
    a = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    ab = a['box']
    dx_stage = 966 - (ab['x'] + ab['w'] / 2)
    sx, sy = stage_xy(page, ab['x'] + ab['w'] / 2, ab['y'] + ab['h'] / 2)
    page.keyboard.down('Alt')
    page.mouse.move(sx, sy); page.mouse.down(); page.mouse.move(sx + dx_stage * px_per, sy, steps=8)
    mid = page.evaluate('MW.StagePro.snapshot()')
    assert mid['guides'] is None and page.locator('#stageProOverlay .sp-guide').count() == 0, mid['guides']
    page.mouse.up()
    page.keyboard.up('Alt')
    idle(page)
    snap_alt = page.evaluate('MW.StagePro.snapshot()')
    a3 = next(o for o in snap_alt['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    center3 = a3['box']['x'] + a3['box']['w'] / 2
    assert center3 > 963, ('Alt 未关闭吸附', center3)
    # 吸附按钮关闭后同样不吸附
    page.evaluate('MW.StagePro.clearSelection()')
    page.locator('#stageSnapBtn').click()
    assert page.evaluate('MW.S.view.snap') is False
    idle(page)
    snap = page.evaluate('MW.StagePro.snapshot()')
    a = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    ab = a['box']
    dx_stage = 955 - (ab['x'] + ab['w'] / 2)
    sx, sy = stage_xy(page, ab['x'] + ab['w'] / 2, ab['y'] + ab['h'] / 2)
    page.mouse.move(sx, sy); page.mouse.down(); page.mouse.move(sx + dx_stage * px_per, sy, steps=8)
    assert page.evaluate('MW.StagePro.snapshot().guides') is None
    page.mouse.up(); idle(page)
    a4 = next(o for o in page.evaluate('MW.StagePro.snapshot()')['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    assert abs(a4['box']['x'] + a4['box']['w'] / 2 - 955) < 2.5, a4['box']
    page.locator('#stageSnapBtn').click()
    assert page.evaluate('MW.S.view.snap') is True

    # 对象边缘吸附：把甲拖到其右边贴近乙的左边（乙 box.x=900）
    page.evaluate("m=>{MW.S.doc.media=m;}", base_media)
    page.evaluate('MW.compileNow()'); idle(page)
    goto_line(page, l2)
    page.evaluate('MW.StagePro.clearSelection()'); idle(page)
    page.evaluate('MW.S.view.snap=true')
    snap = page.evaluate('MW.StagePro.snapshot()')
    a = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    b0 = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '乙')
    want_right = b0['box']['x'] - 4
    dxs = want_right - (a['box']['x'] + a['box']['w'])
    sx, sy = stage_xy(page, a['box']['x'] + a['box']['w'] / 2, a['box']['y'] + a['box']['h'] / 2)
    page.mouse.move(sx, sy); page.mouse.down(); page.mouse.move(sx + dxs * px_per, sy, steps=10)
    mid = page.evaluate('MW.StagePro.snapshot()')
    assert mid['guides'] and any('乙' in g['label'] for g in mid['guides']['x']), mid['guides']
    page.mouse.up(); idle(page)
    a_obj_snap = next(o for o in page.evaluate('MW.StagePro.snapshot()')['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    right_edge = a_obj_snap['box']['x'] + a_obj_snap['box']['w']
    assert abs(right_edge - b0['box']['x']) < 1.2, (right_edge, b0['box']['x'])
    shot(page, '智能吸附-对象边缘.png')

    # 恢复基线与媒体，继续多选/组合变换（先关闭吸附以精确核对组合位移）
    page.evaluate("m=>{MW.S.doc.media=m;}", base_media)
    page.evaluate('MW.compileNow()')
    page.evaluate('MW.S.view.snap=false')
    idle(page)
    goto_line(page, l2)
    page.evaluate('MW.StagePro.clearSelection()')
    idle(page)
    snap = page.evaluate('MW.StagePro.snapshot()')
    a = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    b = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '乙')
    # 单击甲，再 Shift 点击乙
    x1, y1 = stage_xy(page, a['box']['x'] + a['box']['w'] / 2, a['box']['y'] + a['box']['h'] / 2)
    x2, y2 = stage_xy(page, b['box']['x'] + b['box']['w'] / 2, b['box']['y'] + b['box']['h'] / 2)
    page.mouse.click(x1, y1); idle(page)
    page.keyboard.down('Shift'); page.mouse.click(x2, y2); page.keyboard.up('Shift'); idle(page)
    snap_sel = page.evaluate('MW.StagePro.snapshot()')
    assert len(snap_sel['selection']) == 2, snap_sel['selection']
    card2 = page.locator('#stageGeoCard').inner_text()
    assert '已选 2 个对象' in card2 and '左对齐' not in card2  # 按钮是文字：左/中/右
    assert page.locator('#stageGeoCard [data-sp-act="align-left"]').is_visible()
    assert page.locator('#stageGeoCard [data-sp-act="scale-up"]').is_visible()
    shot(page, '多选-组合变换条.png')
    # 组合拖动：从甲拖动 (+60,+36) 逻辑像素，两人一起移动
    a0, b0 = a['box'], b['box']
    page.mouse.move(x1, y1); page.mouse.down(); page.mouse.move(x1 + 60 * px_per, y1 + 36 * px_per, steps=10); page.mouse.up()
    idle(page)
    snap_g = page.evaluate('MW.StagePro.snapshot()')
    a1 = next(o for o in snap_g['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    b1 = next(o for o in snap_g['objects'] if o['kind'] == 'sprite' and o['name'] == '乙')
    assert abs((a1['box']['x'] - a0['x']) - 60) < 2.2 and abs((a1['box']['y'] - a0['y']) - 36) < 2.2, (a0, a1['box'])
    assert abs((b1['box']['x'] - b0['x']) - 60) < 2.2 and abs((b1['box']['y'] - b0['y']) - 36) < 2.2, (b0, b1['box'])
    assert len(snap_g['selection']) == 2
    # 顶对齐
    page.locator('#stageGeoCard [data-sp-act="align-top"]').click()
    idle(page)
    snap_t = page.evaluate('MW.StagePro.snapshot()')
    a2 = next(o for o in snap_t['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    b2 = next(o for o in snap_t['objects'] if o['kind'] == 'sprite' and o['name'] == '乙')
    assert abs(a2['box']['y'] - b2['box']['y']) < 1.2, (a2['box'], b2['box'])
    # 整体放大 10%
    scale_before = page.evaluate("()=>({a:MW.StagePro.snapshot().objects.find(o=>o.kind==='sprite'&&o.name==='甲').box.w})")
    page.locator('#stageGeoCard [data-sp-act="scale-up"]').click()
    idle(page)
    snap_u = page.evaluate('MW.StagePro.snapshot()')
    a3 = next(o for o in snap_u['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    b3 = next(o for o in snap_u['objects'] if o['kind'] == 'sprite' and o['name'] == '乙')
    assert abs(a3['original']['scale'] - 0.418) < 0.002 and abs(b3['original']['scale'] - 0.418) < 0.002, (a3['original'], b3['original'])
    assert abs(a3['box']['w'] / scale_before['a'] - 1.1) < 0.02, (scale_before, a3['box'])
    media_edit = page.evaluate('MW.S.doc.media')
    assert 'scale=0.418' in media_edit, media_edit
    shot(page, '多选-对齐与缩放.png')

    # 框选：空白处拖出矩形覆盖两个立绘（不碰气泡）
    page.evaluate('MW.StagePro.clearSelection()'); idle(page)
    snap = page.evaluate('MW.StagePro.snapshot()')
    sp_boxes = [o['box'] for o in snap['objects'] if o['kind'] == 'sprite']
    top = min(bx['y'] for bx in sp_boxes); bottom = max(bx['y'] + bx['h'] for bx in sp_boxes)
    left = min(bx['x'] for bx in sp_boxes); right = max(bx['x'] + bx['w'] for bx in sp_boxes)
    sx0, sy0 = stage_xy(page, max(2, left - 20), 2)
    sx1, sy1 = stage_xy(page, min(1900, right + 20), min(min(bottom + 20, 690), 1070))
    page.mouse.move(sx0, sy0); page.mouse.down(); page.mouse.move((sx0 + sx1) / 2, (sy0 + sy1) / 2, steps=4); page.mouse.move(sx1, sy1, steps=6)
    mid = page.evaluate('MW.StagePro.snapshot()')
    assert mid['marquee'] and page.locator('#stageProOverlay .sp-marquee').count() == 1
    page.mouse.up(); idle(page)
    snap_m = page.evaluate('MW.StagePro.snapshot()')
    assert len(snap_m['selection']) == 2, snap_m['selection']
    assert snap_m['marquee'] is None

    # ---------- 4. 图层锁定 ----------
    page.evaluate("m=>{MW.S.doc.media=m;}", base_media)
    page.evaluate('MW.compileNow()'); idle(page)
    goto_line(page, l6)
    snap_l = page.evaluate('MW.StagePro.snapshot()')
    bubs = [o for o in snap_l['objects'] if o['kind'] == 'bubble']
    assert bubs, snap_l['objects']
    b0 = bubs[0]
    assert b0['locked'] is True and b0['name'].endswith('常驻'), b0
    page.evaluate('MW.StagePro.clearSelection()'); idle(page)
    bx, by = stage_xy(page, 420, 730)
    page.mouse.click(bx, by); idle(page)
    card_l = page.locator('#stageGeoCard').inner_text()
    assert '已锁定' in card_l, card_l
    assert page.locator('#stageGeoCard [data-sp-act="lock"]').get_attribute('data-locked') == '1'
    before_pos = page.evaluate("()=>{const m=MW.S.doc.media.match(/测试框\\s*=[^\\n]*/)[0];return m}")
    shot(page, '图层锁定-常驻气泡.png')
    # 拖动被锁定的常驻气泡：不应改变媒体坐标
    page.mouse.move(bx, by); page.mouse.down(); page.mouse.move(bx + 70, by + 20, steps=8); page.mouse.up(); idle(page)
    after_pos = page.evaluate("()=>{const m=MW.S.doc.media.match(/测试框\\s*=[^\\n]*/)[0];return m}")
    assert after_pos == before_pos, (before_pos, after_pos)
    assert '已锁定' in page.locator('#stageGeoCard').inner_text()
    # 按 L 解锁后再拖：只改被解锁的对象位置（吸附关闭，核对精确位移）
    page.keyboard.press('l'); idle(page)
    assert page.locator('#stageGeoCard [data-sp-act="lock"]').get_attribute('data-locked') == '0'
    page.evaluate('MW.S.view.snap=false')
    bx2, by2 = stage_xy(page, 420, 730)
    r = page.locator('#stageCanvas').bounding_box(); pe = r['width'] / 1920
    page.mouse.move(bx2, by2); page.mouse.down(); page.mouse.move(bx2 + 48 * pe, by2 + 24 * pe, steps=10); page.mouse.up(); idle(page)
    moved_pos = page.evaluate("()=>{const m=MW.S.doc.media.match(/测试框\\s*=[^\\n]*/)[0];return m}")
    assert moved_pos != before_pos
    assert 'pos=(187,719)' in moved_pos, moved_pos
    page.evaluate('MW.S.view.snap=true')
    # 立绘手动锁定：锁上后不可拖，解锁后可拖
    page.evaluate("m=>{MW.S.doc.media=m;}", base_media); page.evaluate('MW.compileNow()'); idle(page)
    goto_line(page, l2)
    page.evaluate('MW.StagePro.clearSelection()'); idle(page)
    snap = page.evaluate('MW.StagePro.snapshot()')
    a = next(o for o in snap['objects'] if o['kind'] == 'sprite' and o['name'] == '甲')
    sx, sy = stage_xy(page, a['box']['x'] + a['box']['w'] / 2, a['box']['y'] + a['box']['h'] / 2)
    page.mouse.click(sx, sy); idle(page)
    page.locator('#stageGeoCard [data-sp-act="lock"]').click(); idle(page)
    assert page.evaluate('MW.StagePro.snapshot().objects.find(o=>o.kind==="sprite"&&o.name==="甲").locked') is True
    page.mouse.move(sx, sy); page.mouse.down(); page.mouse.move(sx + 50, sy + 20, steps=6); page.mouse.up(); idle(page)
    assert 'pos=(158,195)' in page.evaluate("()=>MW.S.doc.media.match(/角色甲\\s*=[^\\n]*/)[0]")
    page.keyboard.press('l'); idle(page)
    assert page.evaluate('MW.StagePro.snapshot().objects.find(o=>o.kind==="sprite"&&o.name==="甲").locked') is False
    page.mouse.move(sx, sy); page.mouse.down(); page.mouse.move(sx + 40, sy + 20, steps=8); page.mouse.up(); idle(page)
    assert page.evaluate("()=>MW.S.doc.media.match(/角色甲\\s*=[^\\n]*/)[0]").find('pos=(158,195)') < 0

    # ---------- 5. 界面适配与不遮挡工具 ----------
    page.evaluate("m=>{MW.S.doc.media=m;}", base_media); page.evaluate('MW.compileNow()'); idle(page)
    goto_line(page, l2)
    page.evaluate('MW.StagePro.clearSelection()'); idle(page)
    for w, h in [(900, 560), (1440, 900), (1920, 1080)]:
        page.set_viewport_size({'width': w, 'height': h}); page.wait_for_timeout(280)
        bad = page.evaluate('''()=>['coordsBtn','inspectBtn','stageSnapBtn','popoutBtn','gridBtn','safeBtn','subtitleBtn','fitChip','fullscreenBtn'].filter(id=>{
          const el=document.getElementById(id),r=el.getBoundingClientRect();
          return !r.width||!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })''')
        assert not bad, (w, bad)
    page.set_viewport_size({'width': 1440, 'height': 900}); page.wait_for_timeout(250)

    # ---------- 6. 副屏浮动工作区 ----------
    page.evaluate('MW.StagePro.clearSelection()'); idle(page)
    # 实际点击按钮必须打开副屏窗口（浏览器版走独立弹窗；桌面壳走 PiP）
    with page.context.expect_page(timeout=5000) as ep:
        page.locator('#popoutBtn').click()
    pw = ep.value
    pw.wait_for_load_state('domcontentloaded')
    pw.wait_for_selector('#fpPreview')
    page.wait_for_timeout(650)
    pix = pw.evaluate(r'''()=>{const c=document.getElementById('fpPreview');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=400)if(d[i]+d[i+1]+d[i+2]>40)n++;return n;}''')
    assert pix > 50, pix
    tlpix = pw.evaluate(r'''()=>{const c=document.getElementById('fpTimeline');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=40)if(d[i]+d[i+1]+d[i+2]>60)n++;return n;}''')
    assert tlpix > 50, tlpix
    assert page.locator('#popoutBtn').get_attribute('aria-pressed') == 'true'
    # 点时间轴定位
    before_line = page.evaluate('MW.S.selection.line')
    tl = pw.locator('#fpTimeline')
    bb = tl.bounding_box()
    pw.mouse.click(bb['x'] + bb['width'] * 0.72, bb['y'] + bb['height'] * 0.5)
    page.wait_for_timeout(250)
    after_time = page.evaluate('MW.S.time')
    assert after_time > 0, after_time
    # 上一句/下一句按钮可用
    pw.locator('[data-fp="prev"]').click(); page.wait_for_timeout(200)
    pw.locator('[data-fp="toggle"]').click(); page.wait_for_timeout(200)
    assert page.evaluate('MW.S.playing') is True
    pw.locator('[data-fp="toggle"]').click(); page.wait_for_timeout(150)
    assert page.evaluate('MW.S.playing') is False
    pw.screenshot(path=str(OUT / '副屏工作区-窗口.png')) if OUT else None
    pw.locator('[data-fp="close"]').click()
    page.wait_for_timeout(350)
    assert page.evaluate('MW.StagePro.floatingOpen') is False
    assert page.locator('#popoutBtn').get_attribute('aria-pressed') == 'false'
    print('PASS 坐标可视化 / 构图检查（只读） / 智能吸附与 Alt 临时关闭 / 多选组合变换 / 图层锁定 / 副屏工作区', flush=True)
    assert not errors, errors


def main():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/'
    with tempfile.TemporaryDirectory(prefix='stageedit-', dir=TMP) as projects:
        proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects], cwd=ROOT,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(120):
                try:
                    urlopen(url, timeout=1).close(); break
                except OSError: time.sleep(.1)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                try:
                    run(page, url)
                except Exception:
                    shot(page, 'failure.png')
                    print('PAGE TEXT:', page.locator('body').inner_text()[:800], flush=True)
                    raise
                finally:
                    page.close()
                browser.close()
        finally:
            proc.terminate(); proc.wait(timeout=10)


if __name__ == '__main__':
    main()
