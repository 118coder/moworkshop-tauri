# -*- coding: utf-8 -*-
"""本轮编辑器修复回归（隔离临时服务 / 临时工程 / 本机 Edge）。

覆盖：AVG 方括号原文显示编辑、时长文案、源码标签、剧本列表；专业模式剧本区 AVG 卡片样式；
素材箱选中不直接改稿 + 时间轴右键替换；时间轴选中定位稳定；Ctrl+K 裁切 / Delete 删除；
视频超级键（绿幕/自定义抠像 + 循环）与默认回声工坊主题；预览从不从头重播 BGM（按时间轴偏移、复用 <audio>）。
"""
import gzip, json, os, re, shutil, socket, struct, subprocess, tempfile, time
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


def read_emproject(path):
    """读取 .emprojects v3（兼容 v2）容器：返回 (未压缩头, 解压后的 JSON 正文, 原始字节)。"""
    import zlib
    raw = Path(path).read_bytes()
    if raw.startswith(b'EMPROJ3\n'):
        flags, hlen, hcrc, pcrc, rlen = struct.unpack('<IIIIQ', raw[8:32])
        hraw = raw[32:32 + hlen]
        braw = raw[32 + hlen:]
        assert (zlib.crc32(hraw) & 0xffffffff) == hcrc, '头部 CRC32 不匹配'
        assert (zlib.crc32(braw) & 0xffffffff) == pcrc, '正文 CRC32 不匹配'
        head = json.loads(hraw.decode('utf-8'))
        data = gzip.decompress(braw) if (flags & 1) else braw
        assert len(data) == rlen, (len(data), rlen)
        body = json.loads(data.decode('utf-8'))
        assert body.get('version') == 3 and body.get('encoding') == 'gzip', body.keys()
        return head, body, raw
    assert raw.startswith(b'EMPROJ2\n'), raw[:16]
    n = struct.unpack('<I', raw[8:12])[0]
    head = json.loads(raw[12:12 + n].decode('utf-8'))
    body = json.loads(gzip.decompress(raw[12 + n:]).decode('utf-8'))
    assert body.get('version') == 2 and body.get('encoding') == 'gzip', body.keys()
    return head, body, raw


def idle(page):
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=12000)
    page.wait_for_timeout(200)


def fresh(page, rgl=None, media=None, chars=None):
    page.evaluate("""async ({rgl,media,chars})=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      document.querySelectorAll('dialog#mwRelink').forEach(d=>{try{if(d.open)d.close();}catch{}d.remove();});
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
    fresh(page, rgl='<fx:video.bg>:time=(0,40),src=@builtin/impact.webm,loop=1\n[柳在宽]:视频裁切测试')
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
    assert data['lines'][1].startswith('<at>:time=(20,20)'), data
    assert data['lines'][2].startswith('<fx:video.bg>') and 'in=' in data['lines'][2], data
    cues = data['cues']
    assert len(cues) == 2 and cues[0]['start'] == 0 and cues[0]['frames'] == 20 and cues[1]['start'] == 20 and cues[1]['frames'] == 20, data
    assert data['ov'].get('duration') == 20, data
    print('PASS 背景视频 Ctrl+K 裁切：两段视频按裁切点衔接（第二段起点=20）', flush=True)


def test_superkey(page):
    rgl = '<fx:video.bg>:time=(0,20),src=@builtin/impact.webm,key=green,tolerance=40,softness=10,spill=30,loop=0\n[柳在宽]:超级键测试'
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


def test_bgm_fade_effect(page):
    """背景音乐淡入淡出：统一特效语法/中文映射、时间轴 cue、实时预览音量包络。"""
    ev = page.evaluate
    lines = [
        '<BGM>:音乐_雪夜',
        '<fx:fx.bgm.fade>:time=(0,30),mode=in',
        '[柳在宽]:淡入之后测试台词。',
        '<fx:fx.bgm.fade>:time=(0,30),mode=out',
        '<BGM>:stop',
        '[柳在宽]:第二句测试台词。',
    ]
    fresh(page, rgl=chr(10).join(lines))
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();}")
    idle(page)
    data = ev("""()=>{
      const tl=MW.S.tl;
      const cues=(tl.cues||[]).filter(c=>c.id==='fx.bgm.fade').map(c=>({id:c.id,kind:c.kind,start:c.start,frames:c.frames,mode:c.params.mode}));
      MW.CommandZh.setLanguage('zh-CN',{emit:false});
      const zh={in:MW.CommandZh.show('<fx:fx.bgm.fade>:time=(0,30),mode=in'),
        out:MW.CommandZh.show('<fx:fx.bgm.fade>:time=(0,30),mode=out'),
        bgmUpper:MW.CommandZh.show('<BGM>:音乐_雪夜'), bgmLower:MW.CommandZh.show('<bgm>:音乐_雪夜'),
        readBack:MW.CommandZh.read('<背景音乐>:音乐_雪夜')};
      return {cues,zh,audio:(tl.audio||[]).filter(a=>a.kind==='bgm').map(a=>({name:a.name,frame:a.frame}))};
    }""")
    cues = data['cues']
    assert len(cues) == 2 and cues[0]['mode'] == 'in' and cues[1]['mode'] == 'out', data
    assert cues[0]['start'] == 0 and cues[0]['frames'] == 30, data
    assert data['zh']['in'] == '<特效:背景音乐淡入淡出>:时间=(0,30),方式=淡入', data['zh']
    assert data['zh']['out'] == '<特效:背景音乐淡入淡出>:时间=(0,30),方式=淡出', data['zh']
    assert data['zh']['bgmUpper'] == '<背景音乐>:音乐_雪夜' and data['zh']['bgmLower'] == '<背景音乐>:音乐_雪夜', data['zh']
    assert data['zh']['readBack'] == '<BGM>:音乐_雪夜', data['zh']
    assert '配乐' not in data['zh']['bgmUpper'] + data['zh']['bgmLower'], data['zh']
    assert any(a['name'] == '音乐_雪夜' and a['frame'] == 0 for a in data['audio']), data['audio']
    ev("""()=>{
      if(!window.__origAudio)window.__origAudio=window.Audio;
      window.__bgmAudios=[];
      window.Audio=function(src){const a=new window.__origAudio(src);a.__src=String(src||'');window.__bgmAudios.push(a);return a;};
      window.Audio.prototype=window.__origAudio.prototype;
    }""")
    try:
        env = ev("""()=>{
          const S=MW.S, Sound=MW.Sound, tl=S.tl;
          const cues=(tl.cues||[]).filter(c=>c.id==='fx.bgm.fade');
          const fin=cues.find(c=>c.params.mode==='in'), fout=cues.find(c=>c.params.mode==='out');
          const was={sound:S.sound,playing:S.playing,time:S.time,volume:S.volume};
          S.volume=1; S.sound=true; S.playing=true;
          const volAt=(frame)=>{
            S.time=frame; Sound.onSegment(MW.segAt(Math.min(frame,tl.totalFrames-1)));
            const a=window.__bgmAudios.at(-1); return a?Number(a.volume):null;
          };
          const res={
            in0:volAt(fin.start), inMid:volAt(fin.start+fin.frames/2), inAfter:volAt(fin.start+fin.frames+1),
            outStart:volAt(fout.start+1), outMid:volAt(fout.start+fout.frames/2), outEnd:volAt(fout.start+fout.frames-1),
          };
          S.playing=was.playing; S.sound=was.sound; S.volume=was.volume; S.time=was.time;
          MW.Sound.stopBgm(); MW.seekFrame(was.time,{select:false});
          return res;
        }""")
        assert env['in0'] is not None and abs(env['in0']) < 0.02, env
        # 示例曲「音乐_雪夜」媒体定义 volume=0.5（50%），淡入淡出包络再乘这条默认音量。
        assert abs(env['inMid'] - 0.225) < 0.05, env
        assert abs(env['inAfter'] - 0.45) < 0.03, env
        assert env['outStart'] > 0.4 and abs(env['outMid'] - 0.225) < 0.05 and env['outEnd'] < 0.03, env
    finally:
        ev("()=>{if(window.__origAudio){window.Audio=window.__origAudio;delete window.__origAudio;}delete window.__bgmAudios;}")
    print('PASS 背景音乐淡入淡出：语法/中文映射/时间轴 cue/实时音量包络', flush=True)


def test_bgm_global_crossfade_preview(page):
    """背景音乐全局淡入淡出：存在 fx.bgm.fade 时，音乐1→音乐2自动交叉淡化，旧曲尾巴与新曲同时可听，不硬切。"""
    ev = page.evaluate
    rgl = '\n'.join([
        '<BGM>:音乐_雪夜',
        '<fx:fx.bgm.fade>:time=(0,30),mode=in',
        '[柳在宽]:第一段测试。',
        '<BGM>:音乐_弦乐',
        '[柳在宽]:第二段测试。',
        '<wait>:30',
    ])
    fresh(page, rgl=rgl)
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();}")
    idle(page)
    data = ev("""()=>{
      const S=MW.S, Sound=MW.Sound, tl=S.tl, D=MW.StageDomain;
      if(!window.__origAudio)window.__origAudio=window.Audio;
      window.__bgmAudios=[];
      window.Audio=function(src){const a=new window.__origAudio(src);a.__src=String(src||'');window.__bgmAudios.push(a);return a;};
      window.Audio.prototype=window.__origAudio.prototype;
      const bgm=(tl.audio||[]).filter(a=>a.kind==='bgm');
      const F=bgm[1]&&bgm[1].frame;
      const plan=D.bgmPlan(tl.cues,D.bgmRunsFromTimeline(tl));
      const was={sound:S.sound,playing:S.playing,time:S.time,volume:S.volume};
      S.volume=1;S.sound=true;S.playing=true;
      const snap=(frame)=>{
        S.time=frame; Sound.onSegment(MW.segAt(Math.min(frame,tl.totalFrames-1)));
        return window.__bgmAudios.map(a=>({vol:Number(a.volume),paused:a.paused,t:Number(a.currentTime)}));
      };
      const res={F,
        plan:plan.tracks.map(t=>({name:t.name,aS:t.audioStart,aE:t.audioEnd,fi:t.fadeIn,fo:t.fadeOut})),
        baseOld:.9*(MW.mediaVolumeGain?MW.mediaVolumeGain('音乐_雪夜'):1),
        baseNew:.9*(MW.mediaVolumeGain?MW.mediaVolumeGain('音乐_弦乐'):1),
        before:snap(Math.max(0,F-2)), mid:snap(F+15), after:snap(F+32)};
      S.playing=was.playing;S.sound=was.sound;S.volume=was.volume;S.time=was.time;
      Sound.stopBgm();Sound.restart();
      window.Audio=window.__origAudio;delete window.__origAudio;delete window.__bgmAudios;
      return res;
    }""")
    try:
        assert data['F'] and isinstance(data['F'], int) and data['F'] > 0, data
        plan = data['plan']
        assert len(plan) == 2, plan
        # 全局指令存在时：切点处旧曲自动延长淡出、新曲从切点淡入，窗口对齐切点。
        old, new = plan[0], plan[1]
        assert old['fo'] and old['fo']['start'] == data['F'] and old['fo']['end'] == data['F'] + 30, plan
        assert new['fi'] and new['fi']['start'] == data['F'] and new['fi']['end'] == data['F'] + 30, plan
        # 切点前：只有旧曲、满音量。
        b = data['before']
        assert len(b) == 1 and abs(b[0]['vol'] - data['baseOld']) < 0.01, (b, data['baseOld'])
        # 切点中段：两首曲子同时在播，音量都接近各自满音量的一半（平滑交叉淡化，不是硬切）。
        m = data['mid']
        assert len(m) == 2, m
        assert abs(m[0]['vol'] - data['baseOld'] * 0.5) < 0.03, (m, data['baseOld'])
        assert abs(m[1]['vol'] - data['baseNew'] * 0.5) < 0.03, (m, data['baseNew'])
        assert not m[0]['paused'] and not m[1]['paused'], m
        # 新旧曲各自按自己的时间轴起点对齐：旧曲从原曲起点继续走，新曲从切点 0 秒开始走。
        assert m[0]['t'] > 2.0 and 0.3 < m[1]['t'] < 0.8, m
        # 淡化结束：旧曲停止，新曲回到满音量。
        a = data['after']
        assert len(a) == 2 and a[0]['paused'] and not a[1]['paused'], a
        assert abs(a[1]['vol'] - data['baseNew']) < 0.01, (a, data['baseNew'])
    finally:
        ev("()=>{try{MW.Sound.stopBgm();MW.Sound.restart();}catch{}if(window.__origAudio){window.Audio=window.__origAudio;delete window.__origAudio;}delete window.__bgmAudios;}")
    print('PASS 背景音乐全局交叉淡化：音乐1→音乐2旧曲淡出延长、新曲提前淡入、双方同时发声且自然过渡', flush=True)


def test_video_asset_rename_and_superkey(page):
    """普通模式视频页：改名并同步引用；超级键面板应用并同步现有引用/后续插入；抠像预览。"""
    ev = page.evaluate
    fresh(page)
    ev("async()=>{await MW.setMode('normal');}")
    page.wait_for_selector('#echoNormal')
    page.wait_for_timeout(400)
    page.locator('#echoNormal [data-open="media-Video"]').click()
    page.wait_for_timeout(350)
    ev("""async()=>{
      const cv=document.createElement('canvas'),ctx=cv.getContext('2d');cv.width=96;cv.height=64;
      const stream=cv.captureStream(10),rec=new MediaRecorder(stream,{mimeType:'video/webm'}),chunks=[];
      rec.ondataavailable=e=>chunks.push(e.data);rec.start();
      for(let i=0;i<5;i++){ctx.fillStyle='#00b140';ctx.fillRect(0,0,48,64);ctx.fillStyle='#e23a2e';ctx.fillRect(48,0,48,64);await new Promise(r=>setTimeout(r,110));}
      await new Promise(r=>{rec.onstop=r;rec.stop()});stream.getTracks().forEach(t=>t.stop());
      const file=new File(chunks,'短片.webm',{type:'video/webm'}),dt=new DataTransfer();dt.items.add(file);
      const input=document.querySelector('#echoNormal [data-video-file]');input.files=dt.files;input.dispatchEvent(new Event('change'));
    }""")
    page.wait_for_selector('#echoNormal .en-video-card')
    page.locator('#echoNormal .en-video-card').first.click()
    page.wait_for_selector('#echoNormal #enVideoName')
    bg = ev("""()=>{
      const wrap=document.querySelector('.en-video-keyview');
      const btns=[...document.querySelectorAll('button[data-video-bg]')];
      const info=()=>({mode:wrap.dataset.videoBg,on:btns.filter(b=>b.classList.contains('on')).map(b=>b.dataset.videoBg)});
      const before=info();
      btns.find(b=>b.dataset.videoBg==='white').click();
      const white={...info(),bg:getComputedStyle(wrap.querySelector('.en-video-preview')).backgroundColor};
      btns.find(b=>b.dataset.videoBg==='black').click();
      const black={...info(),bg:getComputedStyle(wrap.querySelector('.en-video-preview')).backgroundColor};
      btns.find(b=>b.dataset.videoBg==='checker').click();
      const checker={...info(),img:getComputedStyle(wrap.querySelector('.en-video-preview')).backgroundImage};
      return {labels:btns.map(b=>b.textContent.trim()),before,white,black,checker,stored:localStorage.getItem('mw.video.previewBg')};
    }""")
    assert bg['labels'] == ['纯白底', '纯黑底', '棋盘透明格'], bg
    assert bg['before']['mode'] == 'checker' and bg['before']['on'] == ['checker'], bg
    assert bg['white']['mode'] == 'white' and bg['white']['on'] == ['white'] and bg['white']['bg'] == 'rgb(255, 255, 255)', bg
    assert bg['black']['mode'] == 'black' and bg['black']['on'] == ['black'] and bg['black']['bg'] == 'rgb(0, 0, 0)', bg
    assert bg['checker']['mode'] == 'checker' and 'gradient' in bg['checker']['img'], bg
    assert bg['stored'] == 'checker', bg
    meta = ev("""()=>({sel:MWEcho.state.videoSel,name:document.querySelector('#enVideoName').value,
      key:document.querySelector('[data-video-key="key"]')?.value,apply:!!document.querySelector('[data-video-key-apply]'),
      canvas:!!document.querySelector('canvas[data-video-keyed]')})""")
    assert meta['sel'].startswith('@video/') and meta['key'] == 'none' and meta['apply'] and meta['canvas'], meta
    old_path = meta['sel']
    ev("""async(oldPath)=>{const d=MW.S.doc;
      d.rgl='<fx:video.bg>:time=(0,30),src='+oldPath+',loop=1'+String.fromCharCode(10)+'[柳在宽]:测试';
      await MW.compileNow();}""", old_path)
    page.fill('#enVideoName', '开场视频')
    page.locator('[data-video-rename]').click()
    page.wait_for_function("()=>MWEcho.state.videoSel && MWEcho.state.videoSel.includes('开场视频')", timeout=10000)
    page.wait_for_timeout(500)
    rn = ev("()=>({sel:MWEcho.state.videoSel,name:document.querySelector('#enVideoName')?.value,line:MW.getLine(1)})")
    assert rn['sel'] == '@video/开场视频.webm' and rn['name'] == '开场视频.webm', rn
    assert 'src=@video/开场视频.webm' in rn['line'], rn
    page.select_option('[data-video-key="key"]', 'green')
    ev("""()=>{for(const [k,v] of [['tolerance','60'],['softness','18'],['spill','33']]){
      const el=document.querySelector('[data-video-key="'+k+'"]');el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));}}""")
    page.wait_for_timeout(220)
    assert ev("document.querySelector('.en-video-keyview')?.classList.contains('is-keyed')") is True
    page.locator('[data-video-key-apply]').click()
    page.wait_for_function("()=>/key=green/.test(MW.getLine(1))", timeout=10000)
    page.wait_for_timeout(450)
    applied = ev("""()=>({line:MW.getLine(1),sk:MW.VideoLibrary.videos().find(v=>v.path===MWEcho.state.videoSel)?.superkey,
      badge:document.querySelector('[data-video-key-badge]')?.textContent})""")
    assert 'key=green' in applied['line'] and 'tolerance=60' in applied['line'] and 'spill=33' in applied['line'], applied
    assert applied['sk'] and applied['sk']['key'] == 'green' and applied['sk']['tolerance'] == 60, applied
    assert applied['badge'] == '已启用', applied
    page.locator('[data-video-insert]').click()
    page.wait_for_selector('#vdOk')
    page.wait_for_timeout(250)
    page.locator('#vdOk').click()
    page.wait_for_timeout(1300)
    lines = ev("MW.lines()")
    assert any('src=@video/开场视频.webm' in line and 'key=green' in line and 'tolerance=60' in line for line in lines), lines
    # 右键删除：菜单里有红色危险项；确认后磁盘文件删除，列表与缓存同步移除
    page.locator('#echoNormal .en-video-card').first.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    del_item = page.locator('#ctxRoot .ctx-item', has_text='删除视频')
    assert del_item.count() == 1 and 'danger' in (del_item.get_attribute('class') or '')
    del_item.click()
    page.wait_for_selector('.native-dialog')
    assert '磁盘' in page.locator('.native-dialog .nd-msg').inner_text()
    page.locator('.native-dialog .btn.primary').click()
    page.wait_for_function("()=>!document.querySelector('#echoNormal .en-video-card')", timeout=10000)
    page.wait_for_timeout(350)
    assert ev("()=>!MWEcho.state.videos.some(v=>v.name==='开场视频.webm') && !MW.VideoLibrary.videos().some(v=>v.name==='开场视频.webm')")
    gone = ev("""async()=>{const r=await fetch('/api/asset?path='+encodeURIComponent('@video/开场视频.webm'));return r.status;}""")
    assert gone == 404, gone
    print('PASS 视频页改名同步引用 + 超级键面板/预览 + 现有引用与后续插入自动生效 + 右键删除文件', flush=True)


def test_video_list_hides_exported_outputs(page, projects):
    """媒体视频页只列用户导入/自备视频；离线出片生成的成片/黑白蒙版不进入列表。"""
    ev = page.evaluate
    fresh(page)
    ev("async()=>{await MW.setMode('normal');}")
    page.wait_for_selector('#echoNormal')
    page.wait_for_timeout(300)
    base = Path(projects)
    (base / '.moworkshop' / 'videos').mkdir(parents=True, exist_ok=True)
    (base / '.moworkshop' / 'videos' / '导入视频.mp4').write_bytes(b'imported-video')
    (base / '成片').mkdir(exist_ok=True)
    (base / '成片' / '黑白蒙版-7ac2aef92b78.mp4').write_bytes(b'exported')
    (base / '成片' / '成片-7ac2aef92b78.mp4').write_bytes(b'exported')
    (base / '成片' / '成片-7ac2aef92b78.alpha.mp4').write_bytes(b'exported')
    (base / '成片-7ac2aef92b78.mp4').write_bytes(b'exported')
    (base / '黑白蒙版-7ac2aef92b78.mp4').write_bytes(b'exported')
    (base / '用户放入.mp4').write_bytes(b'user-video')
    ev("""async()=>{
      await MW.api.save('视频列表校验', MW.S.doc);
      await MW.api.load('视频列表校验');
    }""")
    page.locator('#echoNormal [data-open="media-Video"]').click()
    page.wait_for_timeout(350)
    page.locator('#echoNormal [data-video-refresh]').click()
    page.wait_for_function("()=>MWEcho.state.videos && MWEcho.state.videos.length >= 2", timeout=10000)
    page.wait_for_timeout(250)
    info = ev("""async()=>({
      api:(await MW.api.perfVideos()).videos.map(v=>v.path),
      cards:[...document.querySelectorAll('#echoNormal .en-video-card')].map(b=>b.dataset.videoCard),
    })""")
    paths = info['api']
    assert '@video/导入视频.mp4' in paths and '@/用户放入.mp4' in paths, info
    assert not any(('成片' in p or '黑白蒙版' in p) for p in paths), info
    assert set(info['cards']) == set(paths), info
    assert not any(('成片' in c or '黑白蒙版' in c) for c in info['cards']), info
    print('PASS 视频媒体页隐藏成片/黑白蒙版等导出产物，只保留用户录入/导入的视频', flush=True)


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
    page.keyboard.press('Tab');page.get_by_role('option',name='切换背景',exact=True).click()
    match(201,'<background>:',top);key('Tab');key('Tab');match(201,'<background>:black',top)
    key('Alt+ArrowUp');match(200,'<background>:black',top)
    key('Alt+ArrowDown');match(201,'<background>:black',top)
    key('Control+z');key('Control+z');match(201,'<background>:black',top)
    key('Alt+F10');key('End');assert page.evaluate("document.activeElement.dataset.ract")== 'intelImport'
    key('Home');key('ArrowDown');key('Enter');match(201,'<background>:',top)
    key('Control+y');match(201,'<background>:black',top)
    assert page.evaluate('''()=>{
      const buttons=Array.from(document.querySelectorAll('.rgl-rail button'));
      return buttons.length===13 && ["magic","templates","dialogue"].every(key=>buttons.some(b=>b.dataset.ract===key)) && buttons.filter(b=>!b.tabIndex).length===1 &&
        !buttons.some(b=>['tab','synth','dub'].includes(b.dataset.ract)) &&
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
    print('PASS script: 460 rows, Tab/IME, focus, selection, scroll, history, redraw, line moves, find and 13 tools',flush=True)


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

    # 点击「试播」：当前选中第 5 张卡时，从选中的卡片开始播到本段结尾；右侧预览播放，到段尾自动停，不切到第二段。
    ev("()=>document.querySelector('#avgPreviewPlay').click()")
    first_after_click = ev("()=>({line:MW.segAt(MW.S.time)?.line||0,time:MW.S.time,playing:MW.S.playing})")
    assert first_after_click['playing'] and first_after_click['line'] >= 5, f'试播应从选中卡片（第 5 行）开始：{first_after_click}'
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=6;}", timeout=15000)
    av = ev("""()=>{const s=MW.segAt(MW.S.time),list=document.querySelector('#avgBlocks .avg-block-list'),
        row=document.querySelector('#avgBlocks [data-blk].follow-current'),b=document.querySelector('#avgFollowBtn'),pb=document.querySelector('#avgPreviewPlay');
      return {line:s&&s.line,follow:row?Number(row.dataset.line):0,top:list?list.scrollTop:-1,
        tab:MW.AVG.state.activeTabId,view:document.body.dataset.avgView,debug:MW.AVG.state.debug,full:MW.AVG.state.perfFullscreen,
        pressed:b&&b.getAttribute('aria-pressed'),proPressed:document.querySelector('#scriptFollowBtn')?.getAttribute('aria-pressed'),
        pvText:pb?.textContent,pvPressed:pb?.getAttribute('aria-pressed'),pvW:document.querySelector('#avgMirror')?.getBoundingClientRect().width||0};}""")
    assert av['view'] == 'script' and not av['debug'] and not av['full'], f'试播不应进入调试或全屏：{av}'
    assert av['follow'] == av['line'] and av['line'] >= 6, av
    assert av['top'] > 0, f'AVG 本段试播时卡片列表应跟随滚动：{av}'
    assert av['tab'] == tab1, f'试播应留在当前本段：{av}'
    assert av['pressed'] == 'true' and av['proPressed'] == 'true', av
    assert '暂停' in av['pvText'] and av['pvPressed'] == 'true' and av['pvW'] > 0, av
    page.wait_for_function("()=>!MW.S.playing", timeout=15000)
    stop1 = ev("""()=>{const s=MW.segAt(MW.S.time),pb=document.querySelector('#avgPreviewPlay');
      return {line:s?.line||0,tab:MW.AVG.state.activeTabId,pvText:pb?.textContent,pvPressed:pb?.getAttribute('aria-pressed'),
        follow:!!document.querySelector('#avgBlocks [data-blk].follow-current')};}""")
    assert 5 <= stop1['line'] <= 12, f'本段试播应停在第一段内：{stop1}'
    assert stop1['tab'] == tab1, f'本段试播不应自动切到第二段：{stop1}'
    assert '试播' in stop1['pvText'] and stop1['pvPressed'] == 'false' and not stop1['follow'], stop1

    # 关闭跟随播放：本段内播放推进但不高亮、不滚动；重新开启立刻追到当前句。
    ev("()=>document.querySelector('#avgPreviewPlay').click()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=6;}", timeout=10000)
    ev("()=>document.querySelector('#avgFollowBtn').click()")
    aoff = ev("""()=>{const l=document.querySelector('#avgBlocks .avg-block-list'),b=document.querySelector('#avgFollowBtn');
      return {pressed:b.getAttribute('aria-pressed'),stored:localStorage.getItem('mw.followPlay'),
        follow:!!document.querySelector('#avgBlocks [data-blk].follow-current'),top:l.scrollTop,
        line:MW.segAt(MW.S.time)?.line,tab:MW.AVG.state.activeTabId,
        proPressed:document.querySelector('#scriptFollowBtn')?.getAttribute('aria-pressed')};}""")
    assert aoff['pressed'] == 'false' and aoff['stored'] == '0' and not aoff['follow'], aoff
    assert aoff['proPressed'] == 'false', aoff
    page.wait_for_function("(l0)=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=l0+2;}", arg=aoff['line'], timeout=12000)
    aoff2 = ev("""()=>{const s=MW.segAt(MW.S.time),l=document.querySelector('#avgBlocks .avg-block-list');
      return {line:s?.line||0,follow:!!document.querySelector('#avgBlocks [data-blk].follow-current'),top:l.scrollTop,tab:MW.AVG.state.activeTabId};}""")
    assert not aoff2['follow'] and aoff2['line'] >= aoff['line'] + 2, aoff2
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

    # 焦点停在检查器正文输入框时播放（例如点过正文再点预览/空格），也要继续跟随高亮与滚动。
    ev("""async()=>{MW.S.speed=10; MW.FollowPlay.set(true); MW.selectLine(5,{seek:true}); MW.AVG.enter();}""")
    page.wait_for_selector('#avgBlocks .avg-blk')
    ev("()=>{const ta=document.querySelector('#avgInspector textarea'); if(ta)ta.focus(); const l=document.querySelector('#avgBlocks .avg-block-list'); if(l)l.scrollTop=0;}")
    assert ev("()=>document.activeElement?.tagName") == 'TEXTAREA'
    ev("()=>MW.play()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time),row=document.querySelector('#avgBlocks [data-blk].follow-current');return MW.S.playing&&s&&s.line>=6&&row&&Number(row.dataset.line)===s.line;}", timeout=12000)
    ff = ev("""()=>({active:document.activeElement?.tagName||'',top:document.querySelector('#avgBlocks .avg-block-list')?.scrollTop||0})""")
    assert ff['active'] == 'TEXTAREA' and ff['top'] > 0, f'焦点在输入框时播放也应跟随滚动：{ff}'
    ev("()=>MW.pause()")
    page.wait_for_timeout(120)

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
    assert '<fx:fx.flash>' in ev("()=>MW.getLine(4)"), ev("()=>MW.lines()")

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
    assert dragged['lines'][2].startswith('<fx:trans.') and dragged['lines'][3] == '<background>:bg:street', dragged['lines']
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
    head, env, raw = read_emproject(file)
    assert env.get('format') == 'emprojects' and env.get('version') == 3 and env.get('encoding') == 'gzip', env.keys()
    assert head.get('title') == '单文件工程测试' and head.get('version') == 3, head
    assert '[柳在宽]:单文件工程测试。' in env['doc']['rgl'], env['doc']['rgl'][:80]
    assert len(raw) < len(json.dumps(env, ensure_ascii=False).encode('utf-8')), '压缩后的 .emprojects 应小于明文 JSON'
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
    legacy_doc = {**env['project'], **env['doc']}
    (legacy / 'project.json').write_text(json.dumps(legacy_doc, ensure_ascii=False), encoding='utf-8')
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
        head, env, raw = read_emproject(bundle_file)
        assert env.get('format') == 'emprojects' and env.get('version') == 3 and env.get('encoding') == 'gzip', env.keys()
        assert head.get('episode') == '第一集' and head.get('episodes') == saved['eps'], head
        assert env.get('episode') == '第一集' and env.get('episodes') == saved['eps'], (env.get('episode'), env.get('episodes'))
        assert set(env.get('docs', {})) == {'第一集', '第二集', '第三集'}, env.get('docs', {}).keys()
        assert set(env.get('project', {})) >= {'meta', 'config', 'media', 'chars', 'portraits'}, env.get('project', {}).keys()
        for ep in ('第一集', '第二集', '第三集'):
            assert ep + '的内容' in env['docs'][ep]['rgl'], (ep, env['docs'][ep]['rgl'])
            assert 'media' not in env['docs'][ep] and 'chars' not in env['docs'][ep], '每集不应重复保存共享素材表'
        assert len(raw) < len(json.dumps(env, ensure_ascii=False).encode('utf-8')), '压缩后的 .emprojects 应小于明文 JSON'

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
        _head, env, _raw = read_emproject(bundle_file)
        assert set(env['docs']) == {'第一集', '第二集'} and env['episodes'] == ['第一集', '第二集'], env
        print('PASS 完整工程 .emprojects：旧 .rgpj 保存为单文件全剧集、不覆盖原稿、重开可切换/排序/删除', flush=True)
    finally:
        path.unlink(missing_ok=True)
        bundle = TMP / '完整工程测试.emprojects'
        bundle.unlink(missing_ok=True)


def test_emprojects_shared_assets_and_compression(page):
    """工程级素材/角色表在 .emprojects 中共享：第一集新增/修改素材，第二、三集立即可见；v2 压缩容器可列表快读。"""
    ev = page.evaluate
    fresh(page)
    title = '共享素材工程'
    merged = ev("""async(title)=>{
      const base=MW.S.doc, out={};
      for(const ep of ['第一集','第二集','第三集']){
        const d=structuredClone(base);
        d.meta={...d.meta,name:title,author:'旧作者'};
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
    path = TMP / '共享素材工程.rgpj'
    path.write_text(merged, encoding='utf-8')
    try:
        ev("""async(path)=>{await MW.replaceProject(()=>MW.api.rgpjOpen(path,'第一集'),{source:true});}""", str(path))
        saved = ev("""async(title)=>{const r=await MW.saveProject(false,title);return {name:r.name,episodes:r.episodes};}""", title)
        assert saved['name'] == title and set(saved['episodes']) == {'第一集','第二集','第三集'}, saved
        proj_dir = Path(ev('MW.S.server.projectsDir'))
        bundle_file = proj_dir / (title + '.emprojects')
        # 第一集新增媒体与角色，并改作者；保存后应进入工程共享区
        ev("""async()=>{
          MW.S.doc.media += "\\n共享音效 = Audio(filepath='@/audio/shared.wav',volume=100)";
          MW.S.doc.chars += "\\n共享角色\\tdefault\\tNA\\tNA\\tNA\\t0\\t0";
          MW.S.doc.meta.author = '共享作者';
          await MW.compileNow();
          await MW.saveProject(false);
        }""")
        head, body, raw = read_emproject(bundle_file)
        assert head.get('episode') == '第一集' and head.get('episodeCount') == 3, head
        assert '共享音效' in body['project']['media'] and '共享角色' in body['project']['chars'], body['project']
        assert body['project']['meta']['author'] == '共享作者'
        assert all('共享音效' not in (item.get('media') or '') for item in body['docs'].values())
        # 切到第二集/第三集：不需要重新添加素材，直接能看到共享媒体、角色与作者
        for ep in ('第二集', '第三集'):
            state = ev("""async(ep)=>{await MWEcho.openEpisode(ep);await new Promise(r=>setTimeout(r,260));
              return {ep:MW.currentEpisode(),media:MW.S.doc.media,chars:MW.S.doc.chars,author:MW.S.doc.meta.author};}""", ep)
            assert state['ep'] == ep and '共享音效' in state['media'] and '共享角色' in state['chars'] and state['author'] == '共享作者', state
        # 在第三集再加一个媒体并保存，切回第一集同样可见
        ev("""async()=>{MW.S.doc.media += "\\n第三集新增 = Audio(filepath='@/audio/ep3.wav',volume=100)";
          await MW.compileNow();await MW.saveProject(false);}""")
        state = ev("""async()=>{await MWEcho.openEpisode('第一集');await new Promise(r=>setTimeout(r,260));
          return {media:MW.S.doc.media,chars:MW.S.doc.chars};}""")
        assert '共享音效' in state['media'] and '第三集新增' in state['media'] and '共享角色' in state['chars'], state
        # 列表走未压缩头部：标题/是否有剧本可直接读出
        listed = ev("""async()=>{const r=await MW.api.projects();return r.projects.find(p=>p.name==='共享素材工程');}""")
        assert listed and listed.get('title') == title and listed.get('hasScript') is True, listed
        huge = json.dumps(body, ensure_ascii=False).encode('utf-8')
        assert len(raw) < len(huge), ('压缩应显著小于明文', len(raw), len(huge))
        print('PASS .emprojects v2：共享媒体/角色/作者 + gzip 压缩 + 头部快读列表', flush=True)
    finally:
        try:
            ev("async(name)=>{try{await MW.api.deleteProject(name);}catch{}}", title)
        except Exception:
            pass
        path.unlink(missing_ok=True)
        for f in (TMP / 'emprojects-source').glob('*'):
            pass
        bundle = TMP / '共享素材工程.emprojects'
        bundle.unlink(missing_ok=True)
        try:
            fresh(page)
        except Exception:
            pass


def test_fx_target_and_tab(page):
    """统一特效动作：<特效:闪白>:时间=(…),强度=(…),颜色=… 的显示/回译、执行与一路 Tab 补全。"""
    import re
    ev = page.evaluate
    info = ev("""()=>{
      const z=MW.CommandZh;
      const internal='<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy';
      const shown='<特效:震屏=背景>:时间=(0,24),力度=(16,16),方向=乱抖';
      return {shown:z.show(internal),read:z.read(shown),back:z.read(z.show(internal)),
        flashShow:z.show('<fx:fx.flash>:time=(0,24),amount=(0.9,0.9),color=#fff8ea'),
        flashRead:z.read('<特效:闪白>:时间=(0,24),强度=(0.9,0.9),颜色=#fff8ea'),
        oldShown:z.show('<fx:shake=background>:strength=16,dur=24'),
        oldRead:z.read('<fx:shake=background>:strength=16,dur=24'),
        oldPlain:z.show('<fx>:shake,strength=16,dur=24')};
    }""")
    assert info['shown'] == '<特效:震屏=背景>:时间=(0,24),力度=(16,16),方向=乱抖', info
    assert info['read'] == '<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy', info
    assert info['back'] == '<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy', info
    assert info['flashShow'] == '<特效:闪白>:时间=(0,24),强度=(0.9,0.9),颜色=#fff8ea', info
    assert info['flashRead'] == '<fx:fx.flash>:time=(0,24),amount=(0.9,0.9),color=#fff8ea', info
    assert info['oldShown'] == '<fx:shake=background>:strength=16,dur=24', info
    assert info['oldRead'] == '<fx:shake=background>:strength=16,dur=24', info
    assert info['oldPlain'] == '<fx>:shake,strength=16,dur=24', info
    fresh(page, rgl='<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy\n[柳在宽]:震一下。\n<fx:fx.flash>:time=(0,18),amount=(0.8,0.8),color=#ff0000\n[柳在宽]:闪一下。')
    compiled = ev("""()=>MW.S.tl.segments.filter(s=>s.scene&&(s.scene.shake>0||s.scene.flash>0)).map(s=>({
      line:s.line,shake:s.scene.shake,flash:s.scene.flash,color:s.scene.flashColor||'',target:s.scene.fxParams?.target||''}))""")
    assert any(c['line'] == 1 and c['target'] == 'background' and c['shake'] == 16 for c in compiled), compiled
    assert any(c['line'] == 3 and c['flash'] > 0 and c['color'] == '#ff0000' for c in compiled), compiled

    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
    page.wait_for_selector('#rglInput:not([readonly])')
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')

    def choose(text):
        page.wait_for_selector('#rglPopup:not([hidden])')
        btn = page.locator('#rglPopup button').filter(has_text=re.compile(r'^\s*' + re.escape(text) + r'\s*$')).first
        assert btn.count(), (text, page.locator('#rglPopup').inner_text())
        btn.click(); page.wait_for_timeout(90)

    page.keyboard.press('Tab'); choose('特效')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    groups = page.locator('#rglPopup button').all_text_contents()
    assert any('瞬时特效' in t for t in groups) and any('镜头' in t for t in groups) and any('粒子天气' in t for t in groups), groups
    page.locator('#rglPopup button').filter(has_text='瞬时特效').first.click(); page.wait_for_timeout(90)
    choose('震屏')
    page.keyboard.press('Tab'); choose('只震背景')
    page.keyboard.press('Tab'); choose('时间=(0,24)')
    page.keyboard.press('Tab'); choose('力度=(16,16)')
    page.keyboard.press('Tab'); choose('方向（默认 xy）')
    page.keyboard.press('Tab'); choose('乱抖')
    page.keyboard.press('Escape')
    last = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last == '<特效:震屏=背景>:时间=(0,24),力度=(16,16),方向=乱抖', last
    assert ev("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<fx:fx.shake=background>:time=(0,24),strength=(16,16),dir=xy'
    # 无目标动作：一路 Tab 取默认时间/默认强度 + 颜色参数
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.press('Tab'); choose('特效')
    page.keyboard.press('Tab')
    page.locator('#rglPopup button').filter(has_text='瞬时特效').first.click(); page.wait_for_timeout(90)
    choose('闪白')
    page.keyboard.press('Tab'); choose('默认 时间=(0,24)')
    page.keyboard.press('Tab'); choose('默认 强度=(0.9,0.9)')
    page.keyboard.press('Tab'); choose('颜色（默认 #fff8ea）')
    page.keyboard.press('Tab'); choose('#fff8ea')
    page.keyboard.press('Escape')
    last2 = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last2 == '<特效:闪白>:时间=(0,24),强度=(0.9,0.9),颜色=#fff8ea', last2
    assert ev("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<fx:fx.flash>:time=(0,24),amount=(0.9,0.9),color=#fff8ea'
    # 定时指令也改成命名时间元组：<定时>:时间=(0,30),轨道=1
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.press('Tab'); choose('定时')
    page.keyboard.press('Tab'); choose('默认 时间=(0,30)')
    page.keyboard.press('Tab'); choose('轨道=')
    page.keyboard.press('Tab'); choose('1')
    page.keyboard.press('Escape')
    last3 = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last3 == '<定时>:时间=(0,30),轨道=1', last3
    assert ev("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<at>:time=(0,30),track=1'
    print('PASS 统一特效动作：<特效:闪白>:时间=(0,24),强度=(0.9,0.9),颜色=#fff8ea + <定时>:时间=(0,30),轨道=1 显示/回译、执行与一路 Tab 补全', flush=True)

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
        assert page.locator('#expXmlSrt').count() == 1 and not page.locator('#expXmlSrt').is_checked()
        assert '同时导出字幕 SRT' in page.locator('#expXmlOpts').inner_text()
        page.locator('#expXmlOpts [data-exp-track="bg"]').check()
        page.locator('#expRun').click()
        page.wait_for_function('()=>window.__exp.length===1', timeout=5000)
        call = ev('window.__exp[0]')
        assert call[1] == 'xml' and call[4] == ['bg'], call
        # 勾选同时导出字幕：追加 srt 导出请求
        page.locator('#expXmlSrt').check()
        page.locator('#expRun').click()
        page.wait_for_function('()=>window.__exp.length===3', timeout=5000)
        extra = ev('window.__exp.slice(1)')
        assert [x[1] for x in extra] == ['xml', 'srt'], extra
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

    # 音频页：底部保留【音效】【背景音乐】【音效魔术师】三个入口，删除/副本仍走右键
    ev("MWEcho.open({id:'media-Audio',kind:'media',type:'Audio'})")
    page.wait_for_timeout(120)
    page.locator('#echoNormal .en-card').filter(has_text='KK_Clock').first.click()
    page.wait_for_timeout(120)
    foot = ev("""()=>({text:document.querySelector('#echoNormal footer.en-actions')?.innerText||'',
      buttons:[...document.querySelectorAll('#echoNormal footer.en-actions button')].map(b=>b.textContent.trim()),
      hasMagic:!!document.querySelector('#echoNormal footer.en-actions [data-act=openSoundStudio]'),
      newAudio:document.querySelectorAll('#echoNormal footer.en-actions [data-newmedia="Audio"]').length,
      newBgm:document.querySelectorAll('#echoNormal footer.en-actions [data-newmedia="BGM"]').length,
      old:!!document.querySelector('#echoNormal footer.en-actions [data-batch-media],#echoNormal footer.en-actions [data-act=deleteMedia],#echoNormal footer.en-actions [data-act=dupMedia]')})""")
    assert foot['hasMagic'] and foot['newAudio'] == 1 and foot['newBgm'] == 1 and not foot['old'], foot
    assert foot['buttons'] == ['音效', '背景音乐', '音效魔术师'], foot

    # 音频属性：用途默认【不定义】，可切节奏音/音效魔术，并保留打开按钮
    props = ev("""()=>({mode:document.querySelector('#enProps [data-audio-magic=mode]')?.value||'',
      opts:[...document.querySelectorAll('#enProps [data-audio-magic=mode] option')].map(o=>o.textContent.trim()),
      btn:!!document.querySelector('#enProps [data-act=openAudioMagic]'),
      text:document.querySelector('#enProps')?.innerText||''})""")
    assert props['mode'] == 'none' and props['btn'], props
    assert props['opts'] == ['不定义', '定义为节奏音', '作为音效魔术'], props
    assert '音效魔术师' in props['text'] and '不定义' in props['text'] and '定义为节奏音' in props['text'] and '作为音效魔术' in props['text'], props
    # 切到另一个音频素材，默认也应是【不定义】（每个素材各自保存用途草稿）
    page.locator('#echoNormal .en-card').filter(has_text='提示').first.click()
    page.wait_for_timeout(100)
    assert ev("()=>document.querySelector('#enProps [data-audio-magic=mode]')?.value") == 'none'
    page.locator('#echoNormal .en-card').filter(has_text='KK_Clock').first.click()
    page.wait_for_timeout(100)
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

    # 剧本编辑器一路 Tab：节奏音 → 音效库素材 → 每几轮播放一次节奏音= → 3 → 从第几句开始= → 3 → 模式= → 替换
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
    page.keyboard.press('Tab'); choose('每几轮播放一次节奏音=')
    page.keyboard.press('Tab'); choose('3')
    page.keyboard.press('Tab'); choose('从第几句开始=')
    page.keyboard.press('Tab'); choose('3')
    page.keyboard.press('Tab'); choose('模式=')
    page.keyboard.press('Tab'); choose('替换')
    page.keyboard.press('Escape')
    last = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last == '<全局:节奏音=KK_Clock 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>', last
    print('PASS 音效魔术师：媒体库按钮清理 + 音频属性下拉/入口 + 音效库节奏音 + 一路 Tab', flush=True)


def test_emprojects_save_after_episode_switch(page):
    """打开 .rgpj 保存后自动落到完整 .emprojects：切到第二集继续保存不能再报“来源已变化”。"""
    ev = page.evaluate
    src_dir = TMP / 'emprojects-source'
    src_dir.mkdir(exist_ok=True)
    path = src_dir / '切集保存回归.rgpj'
    title = '切集保存回归'
    try:
        merged = ev("""async(title)=>{
          const base=MW.S.doc, out={};
          for(const ep of ['第一集','第二集','第三集']){
            const d=structuredClone(base);
            d.meta={...d.meta,name:title};
            d.rgl='[A]:'+ep+'的初始内容。';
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
        path.write_text(merged, encoding='utf-8')
        original = path.read_bytes()
        opened = ev("""async(path)=>{const r=await MW.replaceProject(()=>MW.api.rgpjOpen(path,'第一集'),{source:true});
          return {episode:r.episode,episodes:MW.S.episodes,title:MW.S.doc.meta.name};}""", str(path))
        assert opened['episode'] == '第一集' and opened['title'] == title, opened
        saved1 = ev("""async()=>{MW.S.doc.rgl='[A]:第一集修改后的内容。';await MW.compileNow();
          const r=await MW.saveProject(false);return {r,src:MW.S.source,lb:MW.S.localBundle};}""")
        assert saved1['r'].get('bundle') is True, saved1
        proj_dir = Path(ev('MW.S.server.projectsDir'))
        bundle_file = proj_dir / (title + '.emprojects')
        assert bundle_file.is_file(), list(proj_dir.glob('*.emprojects'))
        assert path.read_bytes() == original, '普通保存不应改写原 .rgpj'
        # 切到第二集（从完整 .emprojects 读取），修改并保存
        switched = ev("""async()=>{await MWEcho.openEpisode('第二集');await new Promise(r=>setTimeout(r,260));
          return {ep:MW.currentEpisode(),rgl:MW.S.doc.rgl,eps:MW.S.episodes,src:!!MW.S.source,lb:MW.S.localBundle?.name||''};}""")
        assert switched['ep'] == '第二集' and '第二集的初始内容' in switched['rgl'], switched
        saved2 = ev("""async()=>{
          try{
            MW.S.doc.rgl='[A]:第二集修改后的内容。';await MW.compileNow();
            const r=await MW.saveProject(false);
            return {ok:true,r};
          }catch(e){return {ok:false,err:e.message,payload:e.payload||null};}
        }""")
        assert saved2['ok'], saved2
        assert saved2['r'].get('episode') == '第二集' and saved2['r'].get('bundle') is True, saved2
        _head, env, _raw = read_emproject(bundle_file)
        assert env.get('episode') == '第二集' and env.get('episodes') == saved1['r'].get('episodes'), env.get('episodes')
        assert '第一集修改后的内容' in env['docs']['第一集']['rgl'], env['docs']['第一集']['rgl']
        assert '第二集修改后的内容' in env['docs']['第二集']['rgl'], env['docs']['第二集']['rgl']
        assert '第三集的初始内容' in env['docs']['第三集']['rgl'], env['docs']['第三集']['rgl']
        assert path.read_bytes() == original, '切集保存也不应改写原 .rgpj'
        # 再存一次第一集（切回后保存），三集内容仍都在同一个 .emprojects 里
        back = ev("""async()=>{await MWEcho.openEpisode('第一集');await new Promise(r=>setTimeout(r,260));
          MW.S.doc.rgl='[A]:第一集再次修改。';await MW.compileNow();
          try{const r=await MW.saveProject(false);return {ok:true,r};}catch(e){return {ok:false,err:e.message};}}""")
        assert back['ok'], back
        _head, env, _raw = read_emproject(bundle_file)
        assert '第一集再次修改' in env['docs']['第一集']['rgl'] and '第二集修改后的内容' in env['docs']['第二集']['rgl'], env['docs']
        # 重新以本地完整工程打开，再切集保存也正常
        ev("async(name)=>{await MW.loadProject(name);}", title)
        ev("async()=>{await new Promise(r=>setTimeout(r,160));await MWEcho.openEpisode('第二集');await new Promise(r=>setTimeout(r,220));}")
        local = ev("""async()=>{MW.S.doc.rgl='[A]:本地重开后第二集再改。';await MW.compileNow();
          try{const r=await MW.saveProject(false);return {ok:true,r};}catch(e){return {ok:false,err:e.message};}}""")
        assert local['ok'] and local['r'].get('episode') == '第二集', local
        _head, env, _raw = read_emproject(bundle_file)
        assert '本地重开后第二集再改' in env['docs']['第二集']['rgl'] and '第一集再次修改' in env['docs']['第一集']['rgl'], env['docs']
        print('PASS 打开 .rgpj 保存后自动切到完整 .emprojects：切集/再次保存/重开本地工程都不再报来源冲突', flush=True)
    finally:
        path.unlink(missing_ok=True)
        try:
            for f in (TMP / 'emprojects-source').glob('*.rgpj'):
                f.unlink()
        except OSError:
            pass
        try:
            (Path(ev('MW.S.server.projectsDir')) / (title + '.emprojects')).unlink(missing_ok=True)
        except Exception:
            pass


def test_avg_shared_cards_and_interactions(page):
    """AVG 卡片与专业模式共享富文本/小图标/右键；多选试播、双击取消选中、试播从选中卡片开始、左树样式。"""
    ev = page.evaluate
    lines = [
        '#s 札幌',
        '<background>:bg:street',
        '[旁白]:他说[fg:#c53950]约定[/fg]要遵守。',
        '[柳在宽]:第一句。',
        '# mw-fragment 北海道神宫_入口',
        '[旁白]:第二段第一句。',
        '[柳在宽]:第二段第二句。',
        '[柳在宽]:第二段第三句。',
        '<background>:bg:other',
        '[柳在宽]:第三段第一句。',
    ]
    fresh(page, rgl='\n'.join(lines))
    assert ev("()=>!document.querySelector('#projectChip .fmt')"), '顶栏工程名后不应再显示 .rgl/.rgpj'
    ev("async()=>{MW.pause(); MW.S.speed=10; MW.FollowPlay.set(true); await MW.setMode('avg'); MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk')
    page.wait_for_timeout(160)
    # 左树：长标题时“N 条”徽标保持单行不换行小胶囊；章节选中色与片段选中色区分
    ev("()=>{const fr=[...document.querySelectorAll('#avgTree .avg-fr')].find(el=>el.textContent.includes('雪夜街道')); if(fr)fr.click();}")
    page.wait_for_timeout(220)
    tree = ev("""()=>{const sub=document.querySelector('#avgTree .avg-fr .sub'), cs=sub?getComputedStyle(sub):null;
      return {white:cs?.whiteSpace, flexGrow:cs?.flexGrow, h:sub?.getBoundingClientRect().height||0};}""")
    assert tree['white'] == 'nowrap' and tree['flexGrow'] == '0' and 0 < tree['h'] <= 24, tree
    ch_color = ev("""()=>{const ch=document.querySelector('#avgTree .avg-ch'); if(!ch)return ''; ch.click(); return '';}""")
    page.wait_for_timeout(200)
    ch_bg = ev("()=>{const el=document.querySelector('#avgTree .avg-ch.selected'); return el?getComputedStyle(el).backgroundColor:'';}")
    ev("()=>{const fr=[...document.querySelectorAll('#avgTree .avg-fr')].find(el=>el.textContent.includes('雪夜街道')); if(fr)fr.click();}")
    page.wait_for_timeout(220)
    fr_bg = ev("()=>{const el=document.querySelector('#avgTree .avg-fr.selected'); return el?getComputedStyle(el).backgroundColor:'';}")
    assert ch_bg and fr_bg and ch_bg != fr_bg, (ch_bg, fr_bg)

    # 富文本颜色 + 非对白卡小图标（与专业模式同源 ScriptCard）
    info = ev("""()=>{
      const card=[...document.querySelectorAll('#avgBlocks .avg-blk')].find(el=>el.dataset.line==='3');
      const rich=card?.querySelector('.mw-card-text');
      const span=rich?.querySelector('span[style*="color"]');
      const cards=[...document.querySelectorAll('#avgBlocks .avg-blk')].map(c=>({line:Number(c.dataset.line),lead:!!c.querySelector(':scope > .cmd-icon'),leadCls:c.querySelector(':scope > .cmd-icon')?.className||''}));
      const leadEl=document.querySelector('#avgBlocks .avg-blk > .cmd-icon');
      const lcs=leadEl?getComputedStyle(leadEl):null;
      return {html:rich?.innerHTML||'', rawHas:card?.innerText.includes('[fg:')||false, color:span?getComputedStyle(span).color:'',
        cards, radius:lcs?.borderTopLeftRadius||'', bg:lcs?.backgroundColor||''};
    }""")
    assert info['html'] and 'color:#c53950' in info['html'] and not info['rawHas'], info
    assert info['color'] == 'rgb(197, 57, 80)', info
    byline = {c['line']: c for c in info['cards']}
    assert byline.get(1, {}).get('lead') and byline.get(2, {}).get('lead'), byline
    assert not byline.get(3, {}).get('lead') and not byline.get(4, {}).get('lead'), byline
    assert info['radius'] not in ('', '0px') and info['bg'] not in ('', 'rgba(0, 0, 0, 0)'), info

    # 共享内联编辑：双击未选中卡片正文进入编辑，Enter 保存；选中卡片再次双击取消选中
    card4 = page.locator('#avgBlocks .avg-blk[data-line="4"]')
    card4.locator('.mw-card-text').dblclick()
    page.wait_for_selector('#avgBlocks .inline-edit')
    ta = page.locator('#avgBlocks .inline-edit')
    ta.fill('改后的[fg:#c53950]约定[/fg]。')
    ta.press('Enter')
    page.wait_for_function("()=>MW.getLine(4)==='[柳在宽]:改后的[fg:#c53950]约定[/fg]。'", timeout=8000)
    page.wait_for_timeout(220)
    assert '改后的' in ev("()=>document.querySelector('#avgBlocks .avg-blk[data-line=\"4\"]').innerText")
    assert not ev("()=>!!document.querySelector('#avgBlocks .inline-edit')")
    card3 = page.locator('#avgBlocks .avg-blk[data-line="3"]')
    card3.locator('.mw-card-text').click(); page.wait_for_timeout(650)
    assert ev("()=>MW.AVG.state.selected.includes('blk-3')")
    card3.locator('.mw-card-text').dblclick(); page.wait_for_timeout(240)
    assert not ev("()=>MW.AVG.state.selected.includes('blk-3')"), '选中卡片再次双击应取消选中'
    assert not ev("()=>!!document.querySelector('#avgBlocks .inline-edit')"), '双击已选中卡片应取消选中，不进入编辑'

    # 专业模式：共用同一套小图标样式与右键菜单条目
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();}")
    page.wait_for_selector('#scriptList .srow[data-line="2"]')
    pro = ev("""()=>{const icon=document.querySelector('#scriptList .srow .cmd-icon'); const cs=icon?getComputedStyle(icon):null;
      return {radius:cs?.borderTopLeftRadius||'', bg:cs?.backgroundColor||''};}""")
    assert pro['radius'] == info['radius'] and pro['bg'] == info['bg'], (pro, info)
    page.locator('#scriptList .srow[data-line="2"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    pro_labels = [t.strip() for t in page.locator('#ctxRoot .ctx-item').all_inner_texts()]
    for want in ('预览第 2 行画面', '定位剧本位置', '在下方插入台词', '给这行加效果', '创建副本', '删除这行'):
        assert any(want in t for t in pro_labels), (want, pro_labels)
    page.keyboard.press('Escape'); page.wait_for_timeout(120)

    # 回到 AVG 第二段：多选 → 检查器“预览播放所选 N 张” + 同一套右键菜单；仅播放所选范围
    ev("async()=>{await MW.setMode('avg'); MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk')
    ev("()=>{const fr=[...document.querySelectorAll('#avgTree .avg-fr')].find(el=>el.textContent.includes('北海道神宫_入口')); if(fr)fr.click();}")
    page.wait_for_timeout(240)
    c6 = page.locator('#avgBlocks .avg-blk[data-line="6"]')
    c6.click(); page.wait_for_timeout(140)
    page.locator('#avgBlocks .avg-blk[data-line="8"]').click(modifiers=['Shift']); page.wait_for_timeout(200)
    assert ev("()=>MW.AVG.state.selected.join(',')") == 'blk-6,blk-7,blk-8'
    batch_btn = page.locator('#avgInspector [data-avg-act="play-selected"]')
    assert batch_btn.count() == 1 and '预览播放所选 3 张' in batch_btn.inner_text()
    page.locator('#avgBlocks .avg-blk[data-line="7"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    avg_labels = [t.strip() for t in page.locator('#ctxRoot .ctx-item').all_inner_texts()]
    for want in ('预览播放所选 3 张', '预览第 6 行画面', '定位剧本位置', '在下方插入台词', '给这行加效果', '创建副本', '已选 3 个 · 批量删除'):
        assert any(want in t for t in avg_labels), (want, avg_labels)
    for shared in ('定位剧本位置', '在下方插入台词', '给这行加效果', '创建副本'):
        assert any(shared in t for t in pro_labels) and any(shared in t for t in avg_labels), shared
    page.keyboard.press('Escape'); page.wait_for_timeout(120)
    # 预览播放所选：从第 6 行开始（用正常速度并等待进入第 6 行，避免高速播放跨到下一句造成时序抖动）
    ev("()=>{MW.S.speed=1;MW.S.time=0;}")
    page.click('#avgInspector [data-avg-act="play-selected"]')
    page.wait_for_function("()=>MW.S.playing && MW.segAt(MW.S.time)?.line===6", timeout=3000)
    st = ev("()=>{const s=MW.segAt(MW.S.time);return {playing:MW.S.playing,line:s?.line||0,preview:MW.AVG.state.preview.playing};}")
    assert st['playing'] and st['line'] == 6 and st['preview'], st
    ev("()=>MW.pause()"); page.wait_for_timeout(120)
    # 单选第 7 行后点击试播：从选中卡片（第 7 行）开始
    page.locator('#avgBlocks .avg-blk[data-line="7"]').locator('.mw-card-text').click()
    page.wait_for_timeout(180)
    assert ev("()=>MW.AVG.state.selected.join(',')") == 'blk-7'
    ev("()=>{MW.S.speed=1;MW.S.time=0;}")
    ev("()=>document.querySelector('#avgPreviewPlay').click()")
    page.wait_for_function("()=>MW.S.playing && MW.segAt(MW.S.time)?.line===7", timeout=3000)
    st2 = ev("()=>{const s=MW.segAt(MW.S.time);return {playing:MW.S.playing,line:s?.line||0};}")
    assert st2['playing'] and st2['line'] == 7, st2
    ev("()=>MW.pause()"); page.wait_for_timeout(120)
    print('PASS AVG 共享卡片：富文本颜色/小图标/右键菜单/内联编辑/双击取消选中/多选试播/试播从选中卡开始/左树胶囊', flush=True)


def test_normal_char_page_echo_alignment(page):
    """普通模式角色差分列表对齐回声工坊：列表式UI、绿色标题条、右侧分组/自定义列、底部只留角色差分、右键功能。"""
    ev = page.evaluate
    chars = ('Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\t显示名\n'
             '柳在宽\tdefault\tliu\tNA\tTencent::301005\t0\t0\t柳\n'
             '柳在宽\t笑\tliu\tNA\tTencent::301005\t0\t0\t笑柳\n')
    fresh(page, chars=chars)
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({id:'char-柳在宽',kind:'char',name:'柳在宽'});}")
    page.wait_for_selector('#echoNormal .en-grid-diffs .en-diff-card')
    page.wait_for_timeout(180)
    info = ev("""()=>{
      const grid=document.querySelector('#echoNormal .en-grid-diffs');
      const cards=[...document.querySelectorAll('#echoNormal .en-diff-card')];
      const gcs=grid?getComputedStyle(grid):null, ccs=cards[0]?getComputedStyle(cards[0]):null;
      const head=cards[0]?.querySelector('.en-diff-head'), hcs=head?getComputedStyle(head):null;
      const info=cards[0]?.querySelector('.en-diff-info');
      return {gridDisplay:gcs?.display, dir:gcs?.flexDirection, cardCols:ccs?.gridTemplateColumns||'', headBg:hcs?.backgroundColor||'',
        headText:head?.textContent||'', infoText:info?.innerText||'',
        labels:[...document.querySelectorAll('#enProps .en-group-head')].map(x=>x.textContent.trim()),
        rowLabels:[...document.querySelectorAll('#enProps .en-row > label')].map(x=>x.textContent.trim()),
        voiceBtns:document.querySelectorAll('#enProps [data-edit="voice"]').length,
        foot:[...document.querySelectorAll('#echoNormal footer.en-actions button')].map(b=>b.textContent.trim())};
    }""")
    assert info['gridDisplay'] == 'flex' and info['dir'] == 'column', info
    assert info['cardCols'].startswith('92px'), info
    assert info['headBg'] == 'rgb(81, 184, 88)', info
    assert '柳在宽.default' in info['headText'], info
    assert '立绘：' in info['infoText'] and '气泡：' in info['infoText'] and '语音：' in info['infoText'], info
    assert info['labels'] == ['角色', '媒体', '语音', '自定义'], info
    for lab in ('名字', '差分', '立绘', '气泡', '音源', '语速', '语调', '显示名'):
        assert lab in info['rowLabels'], (lab, info['rowLabels'])
    assert info['voiceBtns'] == 3, info
    assert info['foot'] == ['角色差分'], info
    # 选中后标题条仍是回声绿（不被通用卡片选中样式覆盖）
    page.locator('#echoNormal .en-diff-card').nth(1).locator('.en-diff-head').click()
    page.wait_for_timeout(180)
    sel_head = ev("()=>{const el=document.querySelector('#echoNormal .en-diff-card.sel .en-diff-head');return el?getComputedStyle(el).backgroundColor:'';}")
    assert sel_head == 'rgb(81, 184, 88)', sel_head

    # 自定义列：添加+ → 所有行追加默认值；删除- → 整列移除
    page.click('#enProps [data-edit="addCharCol"]')
    page.wait_for_selector('#nativeDialogRoot #ndInput')
    page.fill('#nativeDialogRoot #ndInput', '阵营')
    page.click('#nativeDialogRoot [data-r="1"]')
    page.wait_for_function("()=>MW.S.doc.chars.includes('阵营')", timeout=6000)
    page.wait_for_timeout(150)
    assert ev("()=>[...document.querySelectorAll('#enProps .en-row > label')].some(x=>x.textContent.trim()==='阵营')")
    assert all('\tinit' in ln for ln in ev("()=>MW.S.doc.chars.split('\\n').slice(1)")), ev("()=>MW.S.doc.chars")
    page.click('#enProps [data-edit="delCharCol"]')
    page.wait_for_selector('#nativeDialogRoot #ndInput')
    page.fill('#nativeDialogRoot #ndInput', '阵营')
    page.click('#nativeDialogRoot [data-r="1"]')
    page.wait_for_selector('#nativeDialogRoot .nd-box')
    page.click('#nativeDialogRoot [data-r="1"]')
    page.wait_for_function("()=>!MW.S.doc.chars.includes('阵营')", timeout=6000)
    page.wait_for_timeout(150)
    assert ev("()=>[...document.querySelectorAll('#enProps .en-row > label')].some(x=>x.textContent.trim()==='显示名')")

    # 底部单按钮：角色差分 → 新增差分
    before = ev("()=>MW.S.doc.chars.split('\\n').length")
    page.click('#echoNormal footer.en-actions button')
    page.wait_for_function("(n)=>MW.S.doc.chars.split('\\n').length===n+1", arg=before, timeout=6000)
    page.wait_for_timeout(160)

    # 右键菜单：功能都在右键（插入/复制语法/全选/删除/复制/粘贴/粘贴上方/粘贴属性/保存/排序）
    page.locator('#echoNormal .en-diff-card').first.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    labels = [t.strip() for t in page.locator('#ctxRoot .ctx-item').all_inner_texts()]
    for want in ('插入该差分', '复制语法', '全选', '删除', '复制', '粘贴', '粘贴（上方）', '粘贴属性', '保存'):
        assert any(want in t for t in labels), (want, labels)
    assert any('排序' in t for t in labels), labels
    # 复制 → 粘贴 生成新差分
    page.locator('#ctxRoot .ctx-item').filter(has_text='复制').filter(has_not_text='语法').filter(has_not_text='属性').first.click()
    page.wait_for_timeout(120)
    n_before = ev("()=>MW.S.doc.chars.split('\\n').length")
    page.locator('#echoNormal .en-diff-card').first.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    page.locator('#ctxRoot .ctx-item').filter(has_text='粘贴').filter(has_not_text='上方').filter(has_not_text='属性').first.click()
    page.wait_for_function("(n)=>MW.S.doc.chars.split('\\n').length===n+1", arg=n_before, timeout=6000)
    page.wait_for_timeout(160)
    assert '_cp' in ev("()=>MW.S.doc.chars")
    ev("()=>MW.undo()")
    page.wait_for_timeout(160)
    print('PASS 普通模式角色页对齐回声工坊：列表式UI/绿色标题条/媒体-语音-自定义分组/底部只留角色差分/右键功能', flush=True)


def test_inline_property_edit_and_audio_formats(page):
    """普通模式属性行内编辑：路径/媒体名/数值直接改不弹输入框；带引号 Windows 路径自动清洗；选择按钮一次直开资源管理器；音频格式白名单。"""
    ev = page.evaluate
    media = "\n".join([
        "A = Animation(filepath='assets/portraits/liu-normal.png',scale=1)",
        "音效_键盘 = Audio(filepath='@/audio/old.mp3',volume=100)",
    ])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\nA\tdefault\tA\tNA\tNA\t0\t0"
    fresh(page, media=media, chars=chars)
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({id:'media-Audio',kind:'media',type:'Audio'});}")
    page.wait_for_selector('#enProps [data-val-act="path:filepath"]')
    # 路径值点击直接行内编辑（不弹 native 输入窗）
    page.locator('#enProps [data-val-act="path:filepath"]').click()
    page.wait_for_selector('#enProps .val-inline-input')
    assert ev("()=>!document.querySelector('#nativeDialogRoot .native-dialog')")
    inp = page.locator('#enProps .val-inline-input')
    inp.fill('"D:\\跑团\\音效\\敲击键盘咔咔打字影视音效.mp3"')
    inp.press('Enter')
    page.wait_for_function("()=>MW.S.doc.media.includes('D:/跑团/音效/敲击键盘咔咔打字影视音效.mp3')", timeout=8000)
    media_text = ev("()=>MW.S.doc.media")
    assert 'D:/跑团/音效/敲击键盘咔咔打字影视音效.mp3' in media_text and '\\' not in media_text and '"D:' not in media_text, media_text
    page.wait_for_timeout(300)
    # 媒体名、音量也直接行内修改
    page.locator('#enProps [data-val-act="rename"]').click()
    page.wait_for_selector('#enProps .val-inline-input')
    inp2 = page.locator('#enProps .val-inline-input')
    inp2.fill('键盘声')
    inp2.press('Enter')
    page.wait_for_selector('#nativeDialogRoot .nd-box')
    page.click('#nativeDialogRoot [data-r="1"]')
    page.wait_for_function("()=>MW.S.doc.media.includes('键盘声 = Audio')", timeout=8000)
    page.wait_for_timeout(650)
    page.wait_for_selector('#enProps [data-val-act="num:volume"]')
    page.locator('#enProps [data-val-act="num:volume"]').click()
    page.wait_for_selector('#enProps .val-inline-input')
    inp3 = page.locator('#enProps .val-inline-input')
    inp3.fill('80')
    inp3.press('Enter')
    page.wait_for_function("()=>MW.S.doc.media.includes('volume=80')", timeout=8000)
    page.wait_for_timeout(650)
    # 点「选择」打开内置资源管理器（秒开），选真实文件后路径自动清洗反斜杠
    with tempfile.TemporaryDirectory(prefix='pick-', dir=TMP) as pick_root:
        picked = Path(pick_root) / '新音效.flac'
        picked.write_bytes(b'fLaC' + b'\x00' * 32)
        page.click('#enProps [data-edit="pickFile:filepath"]')
        page.wait_for_selector('.fx-explorer')
        assert not ev("()=>!!document.querySelector('#nativeDialogRoot .native-dialog')")
        # 初始文件夹载入完成后路径框才稳定（否则异步载入会把刚填的路径覆盖回原目录）
        page.wait_for_function("()=>{const c=document.querySelector('[data-fx-count]');return c&&!/正在准备/.test(c.textContent||'');}", timeout=10000)
        page.wait_for_timeout(200)
        page.fill('[data-fx-path]', str(picked))
        page.press('[data-fx-path]', 'Enter')
        # 服务端会把文件路径落到所在文件夹；等目标文件行出现再点选，避免与异步目录刷新竞态。
        page.wait_for_selector('.fx-row:has-text("新音效.flac")', timeout=20000)
        page.locator('.fx-row', has_text='新音效.flac').click()
        page.click('[data-fx-ok]')
        want_pick = str(picked).replace('\\', '/')
        page.wait_for_function("(p)=>MW.S.doc.media.includes(p)", arg=want_pick, timeout=8000)
        assert want_pick in ev("()=>MW.S.doc.media") and '\\' not in ev("()=>MW.S.doc.media")
        assert not ev("()=>!!document.querySelector('#nativeDialogRoot .native-dialog')")
        assert not ev("()=>!!document.querySelector('#enPathInput')"), '不应再弹旧的路径输入弹窗'
    # 兼容：调用方返回带引号/反斜杠路径时仍自动清洗
    ev("""()=>{window.__pickCalls=0;window.__origExplorerPick=MW.FileExplorer.pickFiles;
      MW.FileExplorer.pickFiles=async()=>{window.__pickCalls++;return ['"E:\\\\素材\\\\新音效.flac"'];};}""")
    try:
        page.click('#enProps [data-edit="pickFile:filepath"]')
        page.wait_for_function("()=>MW.S.doc.media.includes('E:/素材/新音效.flac')", timeout=8000)
        assert ev("()=>window.__pickCalls") == 1, '点击选择应只调用一次选择器'
    finally:
        ev("()=>{if(window.__origExplorerPick)MW.FileExplorer.pickFiles=window.__origExplorerPick;}")
    # 音频批量新增接受主流格式
    page.locator('#echoNormal footer.en-actions [data-newmedia="Audio"]').click(button='right')
    page.wait_for_selector('#batchFiles')
    accept = page.locator('#batchFiles').get_attribute('accept') or ''
    for ext in ('mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'wma', 'aiff', 'aif', 'm4b'):
        assert '.' + ext in accept, (ext, accept)
    ev("()=>MW.Dialogs.close()")
    print('PASS 属性行内编辑：路径/媒体名/数值免弹窗 + 引号反斜杠路径清洗 + 选择直开文件框 + 音频格式白名单', flush=True)


def test_media_toolbar_filter_controls(page):
    """媒体工具条精简 + 类型筛选下拉：去掉隐藏异常名/正则/清除，音频/立绘/字体等按素材类型筛选。"""
    ev = page.evaluate
    media = "\n".join([
        "音效A = Audio(filepath='@/a.wav')",
        "音乐B = BGM(filepath='@/b.wav')",
        "立绘C = Animation(filepath='@/c.png')",
        "精灵D = Sprite(filepath='@/d.png')",
        "字体E = Text(fontfile='@/e.ttf')",
        "描边F = StrokeText(fontfile='@/f.ttf')",
    ])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\nA\tdefault\tNA\tNA\tNA\t0\t0"
    fresh(page, media=media, chars=chars)
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({id:'media-Audio',kind:'media',type:'Audio'});}")
    page.wait_for_selector('#enFilter')
    bar = ev("""()=>({normal:!!document.querySelector('#enNormal'),regex:!!document.querySelector('#enRegex'),
      clear:!!document.querySelector('[data-act="searchClear"]'),
      text:document.querySelector('.en-toolbar')?.innerText||'',
      opts:[...document.querySelectorAll('#enFilter option')].map(o=>[o.value,o.textContent])})""")
    assert not bar['normal'] and not bar['regex'] and not bar['clear'], bar
    assert '隐藏异常名' not in bar['text'] and '正则' not in bar['text'] and '清除' not in bar['text'], bar
    assert bar['opts'] == [['', '全部'], ['BGM', '背景音乐'], ['Audio', '音频']], bar['opts']
    def titles():
        return ev("()=>[...document.querySelectorAll('#echoNormal .en-card-title')].map(x=>x.textContent)")
    assert set(titles()) == {'音效A', '音乐B'}, titles()
    page.select_option('#enFilter', 'BGM'); page.wait_for_timeout(140)
    assert titles() == ['音乐B'], titles()
    page.select_option('#enFilter', 'Audio'); page.wait_for_timeout(140)
    assert titles() == ['音效A'], titles()
    ev("()=>MWEcho.open({id:'media-Animation',kind:'media',type:'Animation'})"); page.wait_for_timeout(200)
    opts = ev("()=>[...document.querySelectorAll('#enFilter option')].map(o=>[o.value,o.textContent])")
    assert opts == [['', '全部'], ['Animation', '立绘'], ['Sprite', '简易精灵立绘'], ['GroupedAnimation', '组合立绘'], ['BuiltInAnimation', '内置动画']], opts
    page.select_option('#enFilter', 'Sprite'); page.wait_for_timeout(160)
    assert titles() == ['精灵D'], titles()
    ev("()=>MWEcho.open({id:'media-Text',kind:'media',type:'Text'})"); page.wait_for_timeout(200)
    opts = ev("()=>[...document.querySelectorAll('#enFilter option')].map(o=>[o.value,o.textContent])")
    assert opts == [['', '全部'], ['Text', '字体'], ['StrokeText', '描边字体'], ['RichText', '富文本'], ['HPLabel', '血条标签']], opts
    page.select_option('#enFilter', 'StrokeText'); page.wait_for_timeout(160)
    assert titles() == ['描边F'], titles()
    print('PASS 媒体工具条精简 + 下拉按素材类型筛选（背景音乐/音频/立绘/简易精灵立绘/字体等）', flush=True)


def test_builtin_file_explorer(page):
    """内置素材资源管理器：秒开、类型过滤、图片/音频预览、搜索、多选、文件夹导航、错误路径、键盘、系统框回退、Tauri 进程内优先。"""
    ev = page.evaluate
    norm = lambda s: str(s).replace('\\', '/')
    with tempfile.TemporaryDirectory(prefix='explorer-', dir=TMP) as root:
        rootp = Path(root)
        sub = rootp / '子目录'
        sub.mkdir()
        png = (ROOT / 'frontend' / 'assets' / 'echo' / 'canvas.png').read_bytes()
        (rootp / 'fx-a.png').write_bytes(png)
        (rootp / 'fx-b.png').write_bytes(png)
        (rootp / 'fx-tone.wav').write_bytes(b'RIFF\x00\x00\x00\x00WAVEfmt ')
        (rootp / 'fx-note.txt').write_text('note', 'utf-8')
        (sub / 'fx-c.png').write_bytes(png)
        ev("async()=>{await MW.replaceProject(()=>MW.api.sample());await MW.setMode('normal');}")
        idle(page)
        ms = ev("""async (dir)=>{
          const t=performance.now();
          window.__fxPick = MW.native.pickFiles('image', true, {title:'选择图片测试', initialDir:dir});
          window.__fxPick.then(v=>window.__fxResult=v, e=>window.__fxError=String(e));
          await new Promise(res=>{const c=()=>document.querySelector('.fx-explorer')?res():setTimeout(c,1);c();});
          return performance.now()-t;
        }""", str(rootp))
        assert ms < 150, f'内置资源管理器应秒开，实际 {ms:.1f} ms'
        page.wait_for_function("(p)=>{const el=document.querySelector('[data-fx-path]');return el && el.value.split(String.fromCharCode(92)).join('/')===p && !document.querySelector('.fx-explorer.is-loading')}", arg=norm(rootp))
        names = page.locator('.fx-row .fx-filename').all_text_contents()
        assert names == ['子目录', 'fx-a.png', 'fx-b.png'], names
        # 图片预览
        page.locator('.fx-row', has_text='fx-a.png').click()
        page.wait_for_selector('.fx-pv-media img')
        assert (page.get_attribute('.fx-pv-media img', 'src') or '').startswith('data:image/png;base64,')
        assert (page.text_content('[data-fx-count]') or '').strip() == '已选：fx-a.png'
        # 显示其他文件
        assert page.is_visible('[data-fx-showall]')
        page.check('[data-fx-showall]')
        all_names = page.locator('.fx-row .fx-filename').all_text_contents()
        assert set(all_names) == {'子目录', 'fx-a.png', 'fx-b.png', 'fx-tone.wav', 'fx-note.txt'}, all_names
        page.uncheck('[data-fx-showall]')
        # 搜索筛选
        page.fill('[data-fx-search]', 'b.png')
        page.wait_for_timeout(150)
        assert page.locator('.fx-row .fx-filename').all_text_contents() == ['fx-b.png']
        page.fill('[data-fx-search]', '')
        page.wait_for_timeout(150)
        # 双击文件夹进入 + 上一级
        page.locator('.fx-row', has_text='子目录').dblclick()
        page.wait_for_function("()=>document.querySelector('[data-fx-path]').value.split(String.fromCharCode(92)).join('/').endsWith('/子目录')")
        page.wait_for_selector('.fx-row:has-text("fx-c.png")')
        page.click('[data-fx-up]')
        page.wait_for_function("(p)=>document.querySelector('[data-fx-path]').value.split(String.fromCharCode(92)).join('/')===p", arg=norm(rootp))
        # 错误路径：状态提示且保留原列表
        page.fill('[data-fx-path]', str(rootp / '不存在的目录-xyz'))
        page.press('[data-fx-path]', 'Enter')
        page.wait_for_function("()=>{const s=document.querySelector('[data-fx-status]');return s && (s.textContent.includes('无法打开文件夹') || s.textContent.includes('找不到文件夹'));}")
        assert page.locator('.fx-row .fx-filename').all_text_contents() == ['子目录', 'fx-a.png', 'fx-b.png']
        assert norm(page.input_value('[data-fx-path]')) == norm(rootp)
        # 多选 checkbox + 确认
        page.locator('.fx-row', has_text='fx-a.png').locator('input[type=checkbox]').check()
        page.locator('.fx-row', has_text='fx-b.png').locator('input[type=checkbox]').check()
        assert '已选 2 个文件' in (page.text_content('[data-fx-count]') or '')
        assert (page.text_content('[data-fx-ok]') or '').strip() == '选择 2 个'
        page.click('[data-fx-ok]')
        page.wait_for_function("()=>Array.isArray(window.__fxResult)")
        res = [norm(p) for p in ev("()=>window.__fxResult")]
        assert res == [norm(rootp / 'fx-a.png'), norm(rootp / 'fx-b.png')], res
        # 音频筛选 + 音频预览 + Esc 取消
        ev("""async (dir)=>{
          window.__fxPick2 = MW.native.pickFiles('audio', true, {title:'选择音频', initialDir:dir});
          window.__fxPick2.then(v=>window.__fxResult2=v);
        }""", str(rootp))
        page.wait_for_selector('.fx-explorer')
        page.wait_for_selector('.fx-row:has-text("fx-tone.wav")')
        assert page.locator('.fx-row .fx-filename').all_text_contents() == ['子目录', 'fx-tone.wav']
        page.locator('.fx-row', has_text='fx-tone.wav').click()
        page.wait_for_selector('.fx-pv-audio')
        assert (page.get_attribute('.fx-pv-audio', 'src') or '').startswith('data:audio/wav;base64,')
        page.keyboard.press('Escape')
        page.wait_for_function("()=>Array.isArray(window.__fxResult2)")
        assert ev("()=>window.__fxResult2") == []
        # 键盘：方向键移动 + Enter 确认
        ev("""async (dir)=>{
          window.__fxPick3 = MW.native.pickFiles('image', false, {title:'选择图片', initialDir:dir});
          window.__fxPick3.then(v=>window.__fxResult3=v);
        }""", str(rootp))
        page.wait_for_selector('.fx-row')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('ArrowDown')
        page.keyboard.press('Enter')
        page.wait_for_function("()=>Array.isArray(window.__fxResult3)")
        res3 = [norm(p) for p in ev("()=>window.__fxResult3")]
        assert res3 == [norm(rootp / 'fx-a.png')], res3
        # 内置窗口里的「系统选择框」按钮回退到浏览器原生链路（这里用桩验证）
        ev("""(dir)=>{window.__fxDlgCalls=0;window.__fxOrigDlg=MW.api.dialogPick;
          MW.api.dialogPick=async()=>{window.__fxDlgCalls++;return {ok:true,cancelled:false,path:'E:/素材/外选.png',paths:['E:/素材/外选.png']};};
          window.__fxPick4 = MW.native.pickFiles('image', false, {title:'系统框测试', initialDir:dir});
          window.__fxPick4.then(v=>window.__fxResult4=v);
        }""", str(rootp))
        page.wait_for_selector('[data-fx-system]')
        page.click('[data-fx-system]')
        page.wait_for_function("()=>Array.isArray(window.__fxResult4)")
        assert ev("()=>window.__fxDlgCalls") == 1
        res4 = [norm(p) for p in ev("()=>window.__fxResult4")]
        assert res4 == ['E:/素材/外选.png'], res4
        ev("()=>{if(window.__fxOrigDlg)MW.api.dialogPick=window.__fxOrigDlg;}")
        # Tauri 进程内原生优先：不再调用 /api/dialog/pick
        native = ev("""async (dir)=>{
          window.__tauriCalls=[];
          window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{window.__tauriCalls.push({cmd,args});return ['E:/tauri/x.png'];}};
          try { return await MW.native.pickFilesNative('image', false, {title:'原生', filter:'图片 (*.png)|*.png|所有文件 (*.*)|*.*', initialDir:dir}); }
          finally { delete window.__TAURI_INTERNALS__; }
        }""", str(rootp))
        assert native == ['E:/tauri/x.png'], native
        calls = ev("()=>window.__tauriCalls")
        assert len(calls) == 1 and calls[0]['cmd'] == 'pick_files', calls
        args = calls[0]['args']
        assert args['kind'] == 'image' and args['multiple'] is False and args['title'] == '原生'
        assert norm(args['initialDir']) == norm(rootp) and 'initial_dir' not in args, args
    print('PASS 内置素材资源管理器：秒开/类型过滤/预览/搜索/多选/文件夹/错误路径/键盘/Esc/系统框回退/Tauri 进程内优先', flush=True)


def test_drag_import_media_validation(page):
    """从资源管理器拖入文件：按当前媒体库分类严格校验格式并直接入库，塞错格式给出警告。"""
    ev = page.evaluate
    ev("async()=>{await MW.replaceProject(()=>MW.api.sample()); await MW.setMode('normal');}")
    idle(page)
    ev("""()=>{
      window.__mkDropFile = (spec) => {
        const bin = atob(spec.b64); const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new File([bytes], spec.name, { type: spec.type || '' });
      };
      window.__dragFile = (specs, type) => {
        const dt = new DataTransfer();
        specs.forEach((s) => dt.items.add(window.__mkDropFile(s)));
        const target = document.querySelector('#echoNormal') || document.body;
        const ev = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
        target.dispatchEvent(ev);
        return { prevented: ev.defaultPrevented };
      };
    }""")
    WAV = 'UklGRgAAAABXQVZFAAAAAA=='
    PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
    # 音频页：拖入 wav 直接新增 Audio 素材，悬停提示列出允许格式
    page.locator('[data-open="media-Audio"]').first.click()
    page.wait_for_timeout(200)
    r = ev("specs=>window.__dragFile(specs,'dragover')", [{'name': '拖入音效.wav', 'b64': WAV, 'type': 'audio/wav'}])
    assert r['prevented']
    hint = ev("()=>{const e=document.querySelector('#mwFileDropHint');return e?{t:e.querySelector('[data-hint-title]').textContent,s:e.querySelector('[data-hint-sub]').textContent}:null;}")
    assert hint and '音效' in hint['t'] and '.mp3' in hint['s'], hint
    ev("specs=>window.__dragFile(specs,'drop')", [{'name': '拖入音效.wav', 'b64': WAV, 'type': 'audio/wav'}])
    page.wait_for_function("()=>MWEcho.state.media.some(m=>m.name==='拖入音效'&&m.type==='Audio'&&String(m.args.filepath).includes('拖入音效'))", timeout=8000)
    idle(page)
    # 音频页拖入图片：警告 + 不入库
    ev("()=>{document.querySelector('#toastRoot').innerHTML='';}")
    before = ev("()=>MWEcho.state.media.length")
    ev("specs=>window.__dragFile(specs,'drop')", [{'name': '错图.png', 'b64': PNG, 'type': 'image/png'}])
    page.wait_for_function("()=>document.querySelector('#toastRoot').innerText.includes('格式不匹配')", timeout=4000)
    assert '只接受' in page.locator('#toastRoot').inner_text()
    assert ev("()=>MWEcho.state.media.length") == before
    # 立绘页：拖入图片新增 Animation；拖入音频被拒绝并警告
    page.locator('[data-open="media-Animation"]').first.click()
    page.wait_for_timeout(200)
    ev("specs=>window.__dragFile(specs,'drop')", [{'name': '拖入立绘.png', 'b64': PNG, 'type': 'image/png'}])
    page.wait_for_function("()=>MWEcho.state.media.some(m=>m.name==='拖入立绘'&&m.type==='Animation')", timeout=8000)
    idle(page)
    ev("()=>{document.querySelector('#toastRoot').innerHTML='';}")
    before = ev("()=>MWEcho.state.media.length")
    ev("specs=>window.__dragFile(specs,'drop')", [{'name': '错音.wav', 'b64': WAV, 'type': 'audio/wav'}])
    page.wait_for_function("()=>document.querySelector('#toastRoot').innerText.includes('格式不匹配')", timeout=4000)
    assert '只接受' in page.locator('#toastRoot').inner_text() and ev("()=>MWEcho.state.media.length") == before
    # 位置分类不收文件；非媒体页签提示先切到媒体库分类
    page.locator('[data-open="media-Pos"]').first.click()
    page.wait_for_timeout(200)
    ev("specs=>window.__dragFile(specs,'drop')", [{'name': '无处放.png', 'b64': PNG, 'type': 'image/png'}])
    page.wait_for_function("()=>document.querySelector('#toastRoot').innerText.includes('位置类素材')", timeout=4000)
    page.locator('[data-open^="script-"]').first.click()
    page.wait_for_timeout(200)
    ev("()=>{document.querySelector('#toastRoot').innerHTML='';}")
    ev("specs=>window.__dragFile(specs,'drop')", [{'name': '无处放.png', 'b64': PNG, 'type': 'image/png'}])
    page.wait_for_function("()=>document.querySelector('#toastRoot').innerText.includes('媒体库')", timeout=4000)
    print('PASS 拖入文件：按媒体库分类校验格式直接入库（音频/立绘/位置/非媒体页），格式不符给出警告', flush=True)


def test_sound_syntax_multilang_and_tab(page):
    """声音指令：英文原生语法 + 五语言互译 + 未闭合标签 Tab 补全与参数说明。"""
    ev = page.evaluate
    report = ev(r"""( )=>{
      const z=MW.CommandZh;
      const zh='<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>';
      const expect={
        raw:'<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>',
        'zh-CN':zh,
        'zh-TW':'<全域:節奏音=键盘咔咔打字 每幾輪播放一次節奏音=3 從第幾句開始=3 模式=替換>',
        ja:'<グローバル:リズム音=键盘咔咔打字 何回ごとにリズム音を再生=3 何句目から=3 モード=置換>',
        ko:'<전역:리듬음=键盘咔咔打字 몇주기마다리듬음재생=3 몇번째문장부터=3 모드=교체>'
      };
      for(const [lang,want] of Object.entries(expect)){
        z.setLanguage(lang,{emit:false});
        if(z.show(zh)!==want) throw Error(lang+' 显示失败: '+z.show(zh));
        if(z.read(want)!==zh) throw Error(lang+' 回译失败: '+z.read(want));
      }
      z.setLanguage('zh-CN',{emit:false});
      const en='<soundpreset:nightwatch=robot mix=75 pitch=-3 echo=20 beat=forest every=3 first=3 mode=replace>';
      const zhPreset='<音效预设:nightwatch=机器人 强度=75 音高=-3 回声=20 节奏音=森林语 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>';
      if(z.show(en)!==zhPreset||z.read(en)!==zhPreset) throw Error('预设英文原生→简中失败');
      z.setLanguage('raw',{emit:false});
      if(z.show(zhPreset)!==en||z.read(en)!==zhPreset) throw Error('预设简中→英文原生失败');
      z.setLanguage('zh-CN',{emit:false});
      if(z.show('<global:soundmagic=机器人 mix=90 pitch=0 echo=8 count=5>')!=='<全局:音效魔术=机器人 强度=90 音高=0 回声=8 句数=5>') throw Error('英文变声语法');
      if(z.show('<global:beat=off>')!=='<全局:节奏音=关闭>'||z.show('<global:soundmagic=original>')!=='<全局:音效魔术=原声>') throw Error('关闭/原声映射');
      if(z.show('<global:beat=forest every=3 mode=replace>')!=='<全局:节奏音=森林语 每几轮播放一次节奏音=3 模式=替换>') throw Error('内置节奏音英文名');
      if(z.show('<global:soundmagic=robot mix=90>')!=='<全局:音效魔术=机器人 强度=90>') throw Error('内置变声英文名');
      if(z.show('<soundpreset:nightwatch=minotaur mix=75 beat=forest every=3>')!=='<音效预设:nightwatch=牛头人 强度=75 节奏音=森林语 每几轮播放一次节奏音=3>') throw Error('预设内置名英文');
      if(z.show('# 节奏音:森林语 每=3 首=2')!=='# 节奏音:森林语 每几轮播放一次节奏音=3 从第几句开始=2') throw Error('旧简写每/首应兼容并显示为新参数名');
      if(z.show('<global:beat=键盘咔咔打字 every=3 first=3 mode=replace>')!=='<全局:节奏音=键盘咔咔打字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>') throw Error('英文原生 every/first 保持不变');
      z.setLanguage('raw',{emit:false});
      if(z.show('# 节奏音:')!=='# beat:'||z.show('[甲]<节奏音=')!=='[甲]<beat=') throw Error('未闭合声音片段 raw 映射');
      z.setLanguage('zh-CN',{emit:false});
      if(z.show('<interactive:flip>:')!=='<互动:翻转>:'||z.show('<interactive:exit>:')!=='<互动:退场>:') throw Error('互动别名映射');
      if(z.show('<set:dialog_mode>:on')!=='<设置:对话模式>:交替'||z.show('<set:seat_system>:new')!=='<设置:同场席位制>:同场双席制') throw Error('互动设置别名');
      if(z.show('<background><DG45_shake10=30>:x')!=='<背景><方向45·震屏10=30>:x') throw Error('参数化方法映射');
      if(z.show('<bubble>:气泡("","",<w2w=1>)')!=='<气泡>:气泡("","",<逐字=1>)') throw Error('气泡内嵌方法映射');
      const randomZh='<全局:节奏音=随机打字音(森林语,木鱼) 每几轮播放一次节奏音=2 从第几句开始=1 模式=叠加>';
      const randomEn='<global:beat=random(forest,woodfish) every=2 first=1 mode=overlay>';
      if(z.show(randomEn)!==randomZh||z.read(randomEn)!==randomZh) throw Error('随机打字音英文原生互译失败: '+z.show(randomEn)+' / '+z.read(randomEn));
      for(const [lang,want] of [['zh-TW','<全域:節奏音=隨機打字音(森林語,木魚) 每幾輪播放一次節奏音=2 從第幾句開始=1 模式=疊加>'],
        ['ja','<グローバル:リズム音=ランダムタイプ音(森の言葉,木魚) 何回ごとにリズム音を再生=2 何句目から=1 モード=重ね>'],
        ['ko','<전역:리듬음=랜덤타자음(숲의말,목어) 몇주기마다리듬음재생=2 몇번째문장부터=1 모드=겹치기>']]){
        z.setLanguage(lang,{emit:false});
        if(z.show(randomZh)!==want||z.read(want)!==randomZh) throw Error(lang+' 随机打字音映射失败: '+z.show(randomZh));
      }
      z.setLanguage('zh-CN',{emit:false});
      const rnd=MW.SoundMagic.parse('# 节奏音:随机打字音(森林语,木鱼,哒哒哒,风铃,水滴) 每几轮播放一次节奏音=2');
      if(!rnd||rnd.pool.length!==5) throw Error('随机打字音5个音效解析失败');
      if(MW.SoundMagic.parse('# 节奏音:随机打字音(森林语,木鱼,哒哒哒,风铃,水滴,机械键盘)')!==null) throw Error('随机打字音超过5个应拒绝');
      if(MW.SoundMagic.parse('# 节奏音:随机打字音()')!==null) throw Error('空随机池应拒绝');
      const script=[
        '<soundpreset:nightwatch=机器人 mix=75 pitch=-3 echo=20 beat=森林语 every=3 first=3 mode=replace>',
        '<global:soundmagic=nightwatch count=2>',
        '<global:beat=森林语 every=2 first=2 mode=overlay>',
        '[KP]<beat=水滴 every=2 mode=replace>:一',
        '[KP]:二',
        '[KP]:三',
      ].join('\n');
      const rows=MW.SoundMagic.plan(script,{segments:[4,5,6].map(line=>({line,dialogue:true,frames:1}))});
      const r4=rows.get(4),r5=rows.get(5),r6=rows.get(6);
      if(!r4||r4.fx?.name!=='机器人'||r4.fx.mix!==75||r4.fx.pitch!==-3||r4.fx.echo!==20||r4.beat?.name!=='水滴'||r4.beat.mode!=='替换') throw Error('英文行内节奏音执行失败');
      if(!r5||r5.beat?.name!=='森林语'||r5.beat.every!==2||r5.beat.first!==2||r5.beat.mode!=='叠加'||r5.ordinal!==2||r5.fx?.name!=='机器人') throw Error('英文全局节奏音执行失败');
      if(!r6) throw Error('英文全局指令未生效');
      return true;
    }""")
    assert report
    rgl = '\n'.join(['[A]:第一句。', '[A]:第二句。', '[A]:第三句。', ''])
    fresh(page, rgl=rgl)
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput')
    ev("()=>{MW.CommandZh.setLanguage('zh-CN',{emit:false});const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")

    def popup_buttons():
        page.wait_for_selector('#rglPopup:not([hidden])')
        return page.locator('#rglPopup button').all_text_contents()

    def pick_exact(text):
        btn = page.locator('#rglPopup button').filter(has_text=re.compile(r'^\s*' + re.escape(text) + r'\s*$')).first
        assert btn.count(), (text, page.locator('#rglPopup').inner_text())
        btn.click(); page.wait_for_timeout(110)

    last_line = "()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)"
    # 未写 `>` 的 <全局:节奏音= 也要出 Tab；选完自动补 `>` 并把光标停在 `>` 前继续设参数
    page.keyboard.press('Enter')
    page.keyboard.insert_text('<全局:节奏音=')
    page.keyboard.press('Tab')
    beats = popup_buttons()
    assert '森林语' in beats and '关闭节奏音' in beats, beats[:8]
    assert '每几轮播放一次节奏音' in page.locator('#rglPopup').inner_text() and '从第几句开始' in page.locator('#rglPopup').inner_text()
    pick_exact('森林语')
    assert ev(last_line) == '<全局:节奏音=森林语>'
    page.keyboard.press('Tab')
    keys = popup_buttons()
    assert keys[:4] == ['每几轮播放一次节奏音=', '从第几句开始=', '模式=', '间距='], keys
    assert '每几轮播放一次节奏音=几句一轮' in page.locator('#rglPopup').inner_text() and '从第几句开始=每轮第几句响' in page.locator('#rglPopup').inner_text()
    pick_exact('每几轮播放一次节奏音=')
    page.keyboard.press('Tab')
    assert '每几轮播放一次节奏音：每隔几句有效对白响一次' in page.locator('#rglPopup').inner_text()
    pick_exact('3')
    page.keyboard.press('Tab')
    pick_exact('从第几句开始=')
    page.keyboard.press('Tab')
    assert '从第几句开始：每一轮从第几句开始响' in page.locator('#rglPopup').inner_text()
    pick_exact('3')
    page.keyboard.press('Tab')
    pick_exact('模式=')
    page.keyboard.press('Tab')
    mode_help = page.locator('#rglPopup').inner_text()
    assert '替换=只播节奏并静音原录音' in mode_help and '叠加=保留原录音再叠加节奏' in mode_help and '空白=保留原录音' in mode_help, mode_help
    pick_exact('替换')
    page.keyboard.press('Escape')
    assert ev(last_line) == '<全局:节奏音=森林语 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>'
    assert ev("()=>{const t=document.querySelector('#rglInput');return t.selectionStart===t.value.length-1}")

    # 未闭合的 <全局:音效魔术= 也能补全，并一路设变声参数
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.insert_text('<全局:音效魔术=')
    page.keyboard.press('Tab')
    fx = popup_buttons()
    assert '机器人' in fx and '牛头人' in fx, fx[:6]
    pick_exact('机器人')
    assert ev(last_line) == '<全局:音效魔术=机器人>'
    page.keyboard.press('Tab')
    assert '强度=变声强度' in page.locator('#rglPopup').inner_text()
    pick_exact('强度=')
    page.keyboard.press('Tab')
    assert '强度：变声强度 0~100' in page.locator('#rglPopup').inner_text()
    pick_exact('90')
    page.keyboard.press('Escape')
    assert ev(last_line) == '<全局:音效魔术=机器人 强度=90>'

    # 英文原生显示下输入未闭合 <global:beat= 也能补全，并回译成工程内部简中语法
    ev("()=>MW.CommandZh.setLanguage('raw',{emit:false})")
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.insert_text('<global:beat=')
    page.keyboard.press('Tab')
    assert '森林语' in popup_buttons()
    pick_exact('森林语')
    assert ev(last_line) == '<global:beat=forest>'
    assert ev("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<全局:节奏音=森林语>'
    # 英文原生显示下随机打字音：括号内光标跨语言不跑偏，池名显示为 random(...)
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.insert_text('<global:beat=')
    page.keyboard.press('Tab')
    pick_exact('随机打字音（最多5个音效随机播放）')
    assert ev(last_line) == '<global:beat=random()>'
    assert ev("()=>{const t=document.querySelector('#rglInput');return t.value[t.selectionStart-1]==='('&&t.value[t.selectionStart]===')'}")
    page.keyboard.press('Tab')
    pick_exact('森林语')
    assert ev(last_line) == '<global:beat=random(forest)>'
    page.keyboard.press('Tab')
    pick_exact('完成（继续设置节奏参数）')
    page.keyboard.press('Tab')
    assert '每几轮播放一次节奏音=' in popup_buttons()
    page.keyboard.press('Escape')
    ev("()=>MW.CommandZh.setLanguage('zh-CN',{emit:false})")

    # 注释型声音指令也能 Tab 补全并继续设参数
    ev("()=>{MW.CommandZh.setLanguage('zh-CN',{emit:false});const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.insert_text('# 节奏音:')
    page.keyboard.press('Tab')
    assert '森林语' in popup_buttons()
    pick_exact('森林语')
    assert ev(last_line) == '# 节奏音:森林语'
    page.keyboard.press('Tab')
    assert '每几轮播放一次节奏音=' in popup_buttons()
    pick_exact('每几轮播放一次节奏音=')
    page.keyboard.press('Tab')
    pick_exact('3')
    page.keyboard.press('Escape')
    assert ev(last_line) == '# 节奏音:森林语 每几轮播放一次节奏音=3'

    # 随机打字音：一路 Tab 选音效 → 完成 → 继续设参数
    ev("()=>{MW.CommandZh.setLanguage('zh-CN',{emit:false});const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.insert_text('<全局:节奏音=')
    page.keyboard.press('Tab')
    assert '随机打字音（最多5个音效随机播放）' in popup_buttons()
    pick_exact('随机打字音（最多5个音效随机播放）')
    assert ev(last_line) == '<全局:节奏音=随机打字音()>'
    assert ev("()=>{const t=document.querySelector('#rglInput');return t.value[t.selectionStart-1]==='('&&t.value[t.selectionStart]===')'}")
    page.keyboard.press('Tab')
    pool_buttons = popup_buttons()
    assert '森林语' in pool_buttons and '完成（继续设置节奏参数）' not in pool_buttons, pool_buttons[:8]
    pick_exact('森林语')
    assert ev(last_line) == '<全局:节奏音=随机打字音(森林语)>'
    page.keyboard.press('Tab')
    assert '完成（继续设置节奏参数）' in popup_buttons()
    pick_exact('木鱼')
    assert ev(last_line) == '<全局:节奏音=随机打字音(森林语,木鱼)>'
    page.keyboard.press('Tab')
    pick_exact('完成（继续设置节奏参数）')
    assert ev("()=>{const t=document.querySelector('#rglInput');return t.value.slice(t.selectionStart,t.selectionStart+1)==='>'}")
    page.keyboard.press('Tab')
    assert '每几轮播放一次节奏音=' in popup_buttons()
    pick_exact('每几轮播放一次节奏音=')
    page.keyboard.press('Tab')
    pick_exact('2')
    page.keyboard.press('Tab')
    pick_exact('从第几句开始=')
    page.keyboard.press('Tab')
    pick_exact('1')
    page.keyboard.press('Tab')
    pick_exact('模式=')
    page.keyboard.press('Tab')
    pick_exact('叠加')
    page.keyboard.press('Escape')
    assert ev(last_line) == '<全局:节奏音=随机打字音(森林语,木鱼) 每几轮播放一次节奏音=2 从第几句开始=1 模式=叠加>'

    # 音效魔术师里的 每/首/模式 文案直接说明含义
    ev("()=>MW.SoundStudio.open(1)")
    page.wait_for_selector('.sm-studio')
    page.locator('#sm-tune summary').click()
    box = page.locator('.sm-studio').inner_text()
    assert '遇到原录音时' in box and '从第' in box and '句起先响' in box, box[:600]
    opt = page.locator('#sm-mode option').all_text_contents()
    assert any('空白：保留原录音' in x for x in opt) and any('替换：只播节奏音' in x for x in opt) and any('叠加：保留原录音' in x for x in opt), opt
    ev("()=>MW.Dialogs.close()")
    print('PASS 声音指令：英文原生语法 + 五语言互译 + 未闭合标签 Tab + 参数释义', flush=True)


def test_pro_template_controls_and_slot_bindings(page):
    """演出台：schemaVersion2 稳定编号、外部控制面板多属性联动、区域元数据，以及素材槽当前差分/常驻对象绑定。"""
    ev = page.evaluate
    rgl = "\n".join([
        '<animation>:AnimS',
        '[柳在宽.生气]:第一句用来测试模板外部控制与素材槽绑定。',
        '[柳在宽]:第二句切回默认差分。',
        '[柳在宽]:第三句继续验证联动。',
        '',
    ])
    media = "A = Animation(filepath='liu-normal')\n生气 = Animation(filepath='liu-angry')\nAnimS = Animation(filepath='liu-normal')"
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tA\tNA\tNA\t0\t0\n柳在宽\t生气\t生气\tNA\tNA\t0\t0"
    fresh(page, rgl=rgl, media=media, chars=chars)
    ev("async()=>{MW.S.doc.portraits={柳在宽:{default:'liu-normal',生气:'liu-angry'}};await MW.compileNow();}")
    idle(page)
    ev("async()=>{await MW.setMode('stage');await MW.Composer.enter();}")
    page.wait_for_function("()=>MW.Composer.active&&MW.Composer.doc&&document.querySelector('#cmCanvas')", timeout=8000)
    ev("async()=>{await MW.Composer.run('battle');await MW.Composer.run('page:edit');}")
    page.wait_for_timeout(200)
    # 1) 文档/图层/关键帧稳定编号 + 编码仍为 schemaVersion 2
    info = ev("""()=>{const d=MW.Composer.doc,raw=JSON.parse(MW.SceneEngine.encode(d).split(',data=')[1]);
      return {schema:d.schemaVersion,docId:d.docId,layers:d.layers.map(l=>({id:l.id,uid:l.uid,kids:l.keys.map(k=>k.kid)})),
        rawSchema:raw.schemaVersion,rawDocId:raw.docId,rawUid:raw['图层'][0].uid};}""")
    assert info['schema'] == 2 and info['docId'] and info['rawSchema'] == 2 and info['rawDocId'] == info['docId'], info
    assert all(l['uid'] and all(l['kids']) for l in info['layers']), info['layers'][:2]
    assert info['rawUid'] == info['layers'][0]['uid'], info['rawUid']
    # 2) 外部控制：默认联动当前图层 x，可再加一个图层属性，同一参数同时改两处
    target1 = ev("async()=>{const C=MW.Composer,l=C.doc.layers.find(x=>x.type==='角色');await C.run('select:'+l.id);await C.run('inspTab:props');const d=document.querySelector('#cmControls .cm-template-panels');if(d)d.open=true;return l.id;}")
    page.wait_for_selector('#composer [data-cm=ctlAdd]')
    page.locator('#composer [data-cm=ctlAdd]').click()
    ctl = ev("()=>{const c=MW.Composer.doc.controls[0];return c&&{id:c.id,name:c.name,targets:c.targets};}")
    assert ctl and ctl['targets'] and ctl['targets'][0]['layer'] == target1 and ctl['targets'][0]['prop'] == 'x', ctl
    page.locator('#composer [data-control]').first.fill('700')
    page.locator('#composer [data-control]').first.dispatch_event('change')
    assert ev("id=>Math.round(MW.SceneEngine.pose(MW.Composer.doc.layers.find(l=>l.id===id),0).x)", target1) == 700
    target2 = ev("()=>{const C=MW.Composer,l=C.doc.layers.find(x=>x.type==='角色'&&x.id!==%d);return l?l.id:0;}" % target1)
    if target2:
        page.locator('#composer [data-ctl-target="%s"]' % ctl['id']).select_option('%d|y' % target2)
        page.locator('#composer [data-cm="ctlAddTarget:%s"]' % ctl['id']).click()
        assert ev("()=>MW.Composer.doc.controls[0].targets.length") == 2
        page.locator('#composer [data-control]').first.fill('600')
        page.locator('#composer [data-control]').first.dispatch_event('change')
        pos = ev("ids=>{const E=MW.SceneEngine,d=MW.Composer.doc;return ids.map(id=>{const l=d.layers.find(x=>x.id===id),k=E.pose(l,0);return [Math.round(k.x),Math.round(k.y)];});}", [target1, target2])
        assert pos[0][0] == 600 and pos[1][1] == 600, pos
    # 3) 固定/伸缩/循环区域：可在播放头添加、改起止帧，时间轴出现区域条
    page.locator('#cmRgnKind').select_option('loop')
    page.locator('#composer [data-cm=rgnAdd]').click()
    rgn = ev("()=>{const r=MW.Composer.doc.regions[0];return r&&{id:r.id,kind:r.kind,start:r.start,end:r.end};}")
    assert rgn and rgn['kind'] == 'loop' and rgn['end'] > rgn['start'], rgn
    page.locator('#composer [data-rgn-end]').first.fill(str(rgn['start'] + 37))
    page.locator('#composer [data-rgn-end]').first.dispatch_event('change')
    assert ev("()=>MW.Composer.doc.regions[0].end") == rgn['start'] + 37
    assert page.locator('#cmTracks .cm-region-band').count() == 1
    # 4) 模板往返保留 controls/regions/稳定编号
    roundtrip = ev("""()=>{const E=MW.SceneEngine,d=MW.Composer.doc,line=E.encode(d),back=E.decode(line);
      return {controls:back.controls?.length,regions:back.regions?.length,docId:back.docId,uid:back.layers[0].uid,kid:back.layers[0].keys[0].kid,line};}""")
    assert roundtrip['controls'] == 1 and roundtrip['regions'] == 1 and roundtrip['docId'] == info['docId'] and roundtrip['uid'] == info['layers'][0]['uid'], roundtrip
    # 5) 素材槽绑定：出现当前差分/当前常驻对象选项；按当前台词解析到立绘路径
    ev("()=>{MW.Composer.exit();}")
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_timeout(200)
    ev("()=>{MW.selectLine(2,{seek:false});}")
    ev("async()=>{await MW.setMode('stage');await MW.Composer.enter();await MW.Composer.run('page:edit');}")
    page.wait_for_function("()=>MW.Composer.active&&MW.Composer.doc&&document.querySelector('#cmCanvas')", timeout=8000)
    ev("()=>{MW.selectLine(2,{seek:false});}")
    page.wait_for_timeout(120)
    ev("async()=>{const C=MW.Composer,l=C.doc.layers.find(x=>x.type==='角色');await C.run('select:'+l.id);await C.run('inspTab:props');}")
    opts = ev("()=>[...document.querySelectorAll('#cmControls [data-slot-bind] option')].map(o=>o.value)")
    assert 'current_diff' in opts and 'current_persistent' in opts, opts[:12]
    ev("()=>{const C=MW.Composer,l=C.layer;l.src='';}")
    page.locator('#cmControls [data-slot-bind]').select_option('current_diff')
    diff = ev("()=>{const l=MW.Composer.layer;return {bind:l.extra?.素材绑定,src:l.src};}")
    assert diff['bind'] == 'current_diff' and diff['src'] and diff['src'] != 'NA', diff
    ev("()=>{const C=MW.Composer,l=C.layer;l.src='';}")
    page.locator('#cmControls [data-slot-bind]').select_option('current_persistent')
    persistent = ev("()=>{const l=MW.Composer.layer;return {bind:l.extra?.素材绑定,src:l.src};}")
    assert persistent['bind'] == 'current_persistent' and persistent['src'] and persistent['src'] != 'NA', persistent
    ev("()=>MW.Composer.exit()")
    page.wait_for_timeout(150)
    print('PASS 演出台：schemaVersion2 稳定编号 + 外部控制多属性联动 + 区域 + 素材槽当前差分/常驻对象', flush=True)


def test_builtin_story_presets_and_templates(page):
    """内置预设/模板：参考播放器参数条目可见、可渲染、可套用、不可删除，且不出现第三方项目名称。"""
    ev = page.evaluate
    rgl = "\n".join([
        '<background>:bg_street',
        '[柳在宽.default]:第一句用于套用内置演出模板。',
        '',
    ])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tliu-normal\tNA\tNA\t0\t0"
    fresh(page, rgl=rgl, chars=chars)
    ev("async()=>{MW.S.doc.portraits={柳在宽:{default:'liu-normal'}};await MW.compileNow();MW.selectLine(2,{seek:false});}")
    idle(page)
    cat = ev("""async()=>{
      const r=await MW.api.perfCatalog();
      return {items:r.items.map(i=>({id:i.id,kind:i.kind,name:i.name,source:i.source||'',builtIn:!!i.builtIn,effectId:i.effectId,params:i.params,line:i.line}))};
    }""")
    presets = [i for i in cat['items'] if i['builtIn'] and i['kind'] == 'preset']
    templates = [i for i in cat['items'] if i['builtIn'] and i['kind'] == 'template']
    assert len(presets) >= 30 and len(templates) >= 8, (len(presets), len(templates))
    assert {i['source'] for i in presets} == {'builtin'}, {i['source'] for i in presets}
    assert {i['source'] for i in templates} == {'builtin'}, {i['source'] for i in templates}
    assert all(p['id'].startswith(('preset.a.', 'preset.b.')) for p in presets)
    assert all(t['id'].startswith(('template.a.', 'template.b.')) for t in templates)
    blob = json.dumps(cat, ensure_ascii=False)
    assert not any(bad in blob for bad in ('Story'+'Lite', 'Terra'+'Story', 'terra'+'story', 'Story'+'LitePlayer')), '内置目录不应出现第三方项目名称'
    for p in presets:
        line = ev("async(p)=>{const r=await MW.api.perfRender(p.effectId,p.params);return r.line;}", p)
        assert line and line.startswith('<fx:'), (p['id'], line)
    for t in templates:
        info = ev("""line=>{try{const d=MW.SceneEngine.decode(line);return {n:d.n,layers:d.layers.length,missing:d.layers.filter(l=>!l.uid||!l.keys?.length).length};}catch(e){return {err:String(e&&e.message||e)}}}""", t['line'])
        assert 'err' not in info and info['layers'] >= 1 and info['missing'] == 0, (t['id'], info)
        render_err = ev("""line=>{try{const E=MW.SceneEngine,d=E.decode(line),c=document.createElement('canvas');c.width=320;c.height=180;E.render(c.getContext('2d'),d,Math.floor(d.n/2),false,'内置测试');return '';}catch(e){return String(e&&e.message||e);}}""", t['line'])
        assert render_err == '', (t['id'], render_err)
        zh = ev("line=>MW.CommandZh.show(line)", t['line'])
        assert zh.startswith('<演出模板>'), (t['id'], zh[:80])

    # 演出台：预设库显示内置预设、不能删除、点用能插入剧本
    ev("async()=>{await MW.setMode('stage');}")
    page.wait_for_function("()=>MW.Composer.active", timeout=8000)
    ev("async()=>{await MW.Composer.quick();}")
    page.wait_for_function("()=>MW.Perf.catalog && document.querySelector('#perfLib [data-pf-libtab=effects]')", timeout=10000)
    # 左侧栏目页签：我的预设 / 我的指令（原下栏已移入左栏）；内置条目只读
    assert page.locator('#perfMine').count() == 0, '旧下栏 #perfMine 应已移除'
    page.locator('#perfLib [data-pf-libtab="presets"]').click()
    page.wait_for_selector('#perfLib .pf-saved[data-builtin="1"]')
    assert page.locator('#perfLib .pf-saved[data-builtin="1"]').count() >= 30
    assert page.locator('#perfLib .pf-saved[data-builtin="1"] [data-pf-del]').count() == 0
    left_text = page.locator('#perfLib').inner_text()
    assert not any(bad in left_text for bad in ('Terra'+'Story', 'Story'+'Lite', 'terra'+'story')), '界面不应出现第三方项目名称'
    page.locator('#perfLib [data-pf-libtab="commands"]').click()
    page.wait_for_selector('#perfLib .pf-saved-actions [data-pf-act="import"]')
    page.locator('#perfLib [data-pf-libtab="effects"]').click()
    page.locator('#perfLib [data-pf-group=preset]').click()
    page.wait_for_selector('#perfLib [data-pf-pick^="preset:"]')
    assert page.locator('#perfLib .pf-item').count() >= 30
    page.locator('#perfLib [data-pf-pick="preset:preset.a.grayscale"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('<fx:fx.mono>'))", timeout=8000)
    idle(page)
    # 右栏“这段里已有的演出”粉框区块已删除；底部换成“本句时间轴与轨道预览”
    assert '这段里已有的演出' not in page.locator('#perfParams').inner_text()
    assert page.locator('#perfMini .pf-mini-head').count() == 1
    assert page.locator('#perfMini .pf-mini-clip.fx').count() >= 1
    ev("()=>MW.Perf.exit()")

    # 清除试用插入的特效行，回到干净剧本后测试模板套用
    ev("""async()=>{const lines=MW.lines().filter(l=>!l.startsWith('<fx:'));await MW.mutateScript(a=>{a.splice(0,a.length,...lines);return a;},'测试清理');}""")
    idle(page)
    ev("()=>{MW.selectLine(2,{seek:false});}")
    ev("async()=>{await MW.Composer.enter();}")
    page.wait_for_function("()=>MW.Composer.active && document.querySelector('#composer [data-cm=\"page:templates\"]')", timeout=10000)
    # 内置演出模板已迁入系统容器区（模板只在「系统容器」分类显示，不再占用「我的模板」）
    page.locator('#cmRack [data-cm="rackGroup:系统"]').click()
    page.wait_for_selector('#cmRack .cr-sec-sys .cr-template-card')
    assert page.locator('#cmRack .cr-sec-sys .cr-template-card').count() >= 8
    assert page.locator('#cmRack .cr-sec-sys .cr-template-card [data-cm^="delete:"]').count() == 0
    row = page.locator('#cmRack .cr-sec-sys .cr-template-card', has_text='立绘右跌')
    assert row.count() == 1
    row.click()
    # 第 52 轮起打开模板先弹出「模板预览与容器替换」弹窗，点击「打开到演出台」后载入。
    page.wait_for_selector('#cmTemplateModal [data-tp="apply"]', timeout=8000)
    page.locator('#cmTemplateModal [data-tp="apply"]').click()
    page.wait_for_function("()=>MW.Composer.doc && MW.Composer.doc.layers.some(l=>l.type==='角色')", timeout=8000)
    binds = ev("()=>MW.Composer.doc.layers.map(l=>[l.type,l.extra&&l.extra['素材绑定']])")
    assert ['场景', 'background'] in binds and ['角色', 'current_diff'] in binds, binds
    page.locator('#composer [data-cm="apply"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.startsWith('<compose>') && l.includes('立绘右跌'))", timeout=12000)
    page.wait_for_timeout(500)
    idle(page)
    applied = ev("()=>({rgl:MW.S.doc.rgl,compileError:MW.S.ui.compileError,lines:MW.lines().filter(l=>l.startsWith('<compose>:'))})")
    assert applied['compileError'] is None and len(applied['lines']) == 1, applied
    decoded = ev("line=>{const d=MW.SceneEngine.decode(line);return d.layers.map(l=>({type:l.type,src:l.src,bind:l.extra&&l.extra['素材绑定']}));}", applied['lines'][0])
    assert any(l['type'] == '角色' and l['src'] for l in decoded), decoded
    ev("()=>MW.Composer.exit()")
    print('PASS 内置预设/模板（参考播放器参数转化）：可搜索/渲染/套用/不可删除', flush=True)


def test_perf_mini_timeline_drag(page):
    """演出台底部的本句时间轴：拖动演出条可把演出改到本句任意帧（写回 <at>）。"""
    ev = page.evaluate
    rgl = "\n".join(['<background>:bg_street', '[柳在宽.default]:这一句很长，用来给演出条留出足够的时间轴拖动空间。', ''])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tliu-normal\tNA\tNA\t0\t0"
    fresh(page, rgl=rgl, chars=chars)
    ev("""async()=>{
      MW.S.doc.overrides.lines['2']={duration:180};
      await MW.compileNow();
      MW.selectLine(2,{seek:false});
      await MW.setMode('stage');
    }""")
    page.wait_for_function("()=>MW.Composer.active", timeout=8000)
    ev("async()=>{await MW.Composer.quick();}")
    page.wait_for_function("()=>MW.Perf.catalog && document.querySelector('#perfLib [data-pf-group=act]')", timeout=10000)
    page.locator('#perfLib [data-pf-group=act]').click()
    page.wait_for_selector('#perfLib [data-pf-pick="fx:act.sway"]')
    page.locator('#perfLib [data-pf-pick="fx:act.sway"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('<fx:act.sway>'))", timeout=8000)
    idle(page)
    page.wait_for_selector('#perfMini .pf-mini-clip.fx')
    before = ev("""()=>{const line=MW.lines().findIndex(l=>l.includes('<fx:act.sway>'))+1;const st=MW.stmtOfLine(line);return {line,st:st&&{start:st.start,frames:st.frames,advances:st.advances},left:document.querySelector('#perfMini .pf-mini-clip.fx').style.left};}""")
    clip = page.locator('#perfMini .pf-mini-clip.fx').first
    track = page.locator('#perfMini .pf-mini-track[data-pf-mt-lane="fx"]')
    cb, tb = clip.bounding_box(), track.bounding_box()
    assert cb and tb and tb['width'] > 100, (cb, tb)
    page.mouse.move(cb['x'] + cb['width'] / 2, cb['y'] + cb['height'] / 2)
    page.mouse.down()
    page.mouse.move(cb['x'] + cb['width'] / 2 + tb['width'] * 0.25, cb['y'] + cb['height'] / 2, steps=10)
    page.mouse.up()
    page.wait_for_function("()=>{const ls=MW.lines();const i=ls.findIndex(l=>l.includes('<fx:act.sway>'));return i>0&&ls[i-1].startsWith('<at>:time=(');}", timeout=10000)
    idle(page)
    after = ev("""()=>{const ls=MW.lines();const line=ls.findIndex(l=>l.includes('<fx:act.sway>'))+1;const at=ls[line-2];const st=MW.stmtOfLine(line);const anchorLine=ls.findIndex(l=>l.startsWith('[柳在宽'))+1;const anchor=MW.stmtOfLine(anchorLine);return {line,at,st:st&&{start:st.start,frames:st.frames,advances:st.advances},anchor:anchor&&{start:anchor.start,frames:anchor.frames},left:document.querySelector('#perfMini .pf-mini-clip.fx')?.style.left};}""")
    delta = after['st']['start'] - after['anchor']['start']
    assert after['at'].startswith('<at>:time=(') and 20 <= delta <= 150, (before, after)
    assert after['st']['frames'] == before['st']['frames'] and after['st']['advances'] is False, (before, after)
    assert after['anchor']['frames'] == 180 and after['anchor']['start'] == 0, after
    assert after['left'] and after['left'] != before['left'], (before, after)
    assert page.locator('#perfParams').inner_text().find('左右摇摆') >= 0, '拖动后仍应停留在该演出参数'
    ev("()=>MW.Perf.exit()")
    print('PASS 演出台本句时间轴：拖动演出条写回 <at> 精确开始帧、不改时长与台词', flush=True)


def test_script_progress_bar_and_tlhead_scrollbar(page):
    """播放/定位时当前剧本卡片底部显示进度条；专业时间轴顶部工具栏不出现占位滚动条。"""
    ev = page.evaluate
    rgl = "\n".join([
        '<background>:bg_street',
        '[柳在宽.default]:第一句剧本卡片进度条测试台词，长度足够撑满这一句的时间。',
        '[柳在宽.default]:第二句剧本卡片进度条测试台词，长度也足够撑满这一句的时间。',
        '[柳在宽.default]:第三句剧本卡片进度条测试台词，长度同样足够撑满这一句的时间。',
        '',
    ])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tliu-normal\tNA\tNA\t0\t0"
    fresh(page, rgl=rgl, chars=chars)
    ev("""async()=>{
      for(const n of ['2','3','4']) MW.S.doc.overrides.lines[n]={duration:90};
      await MW.compileNow();
      await MW.setMode('pro');
      MW.S.ui.dock='script';
      MW.selectLine(2,{seek:false});
    }""")
    idle(page)
    page.wait_for_selector('#scriptList .srow[data-line="2"] .srow-progress', state='attached')
    head = ev("""()=>{const h=document.querySelector('.tl-head'),r=h.getBoundingClientRect(),fit=document.querySelector('#tlFit')?.getBoundingClientRect();const cs=getComputedStyle(h);return {scrollbarWidth:cs.scrollbarWidth,overflowY:cs.overflowY,sw:h.scrollWidth,cw:h.clientWidth,fitRight:fit?.right,headRight:r.right};}""")
    assert head['overflowY'] == 'hidden' and head['scrollbarWidth'] == 'none', head
    assert head['fitRight'] is None or head['fitRight'] <= head['headRight'] + 1, head
    ev("()=>{MW.seekFrame(45,{select:false});MW.emit('tick');}")
    page.wait_for_timeout(120)
    p1 = ev("""()=>{const rows=[...document.querySelectorAll('#scriptList .srow')];const row=rows.find(r=>r.dataset.line==='2');const bar=row?.querySelector('.srow-progress');const other=rows.filter(r=>r.dataset.line!=='2'&&r.querySelector('.srow-progress:not([hidden])')).map(r=>r.dataset.line);return {hidden:bar?.hidden,width:bar?.querySelector('i')?.style.width,cls:row?.classList.contains('is-progress'),other};}""")
    assert p1['hidden'] is False and p1['cls'] is True and abs(float((p1['width'] or '0').rstrip('%')) - 50) < 0.1 and p1['other'] == [], p1
    ev("()=>{MW.seekFrame(135,{select:false});MW.emit('tick');}")
    page.wait_for_timeout(120)
    p2 = ev("""()=>{const rows=[...document.querySelectorAll('#scriptList .srow')];const row=rows.find(r=>r.dataset.line==='3');const bar=row?.querySelector('.srow-progress');const old=rows.find(r=>r.dataset.line==='2')?.querySelector('.srow-progress');return {hidden:bar?.hidden,width:bar?.querySelector('i')?.style.width,cls:row?.classList.contains('is-progress'),oldHidden:old?.hidden,oldCls:rows.find(r=>r.dataset.line==='2')?.classList.contains('is-progress')};}""")
    assert p2['hidden'] is False and p2['cls'] is True and abs(float((p2['width'] or '0').rstrip('%')) - 50) < 0.1 and p2['oldHidden'] is True and p2['oldCls'] is False, p2
    print('PASS 剧本卡片播放进度条 + 时间轴顶部工具栏无滚动条裁切', flush=True)


def test_pro_sequence_drag_and_conflicts(page):
    """总剪辑台：序列/全局片段可在时间轴直接拖动；多标记错误一次列全冲突清单，修正后可预览。"""
    ev = page.evaluate
    seq = '# mw-sequence:' + json.dumps({'id': 's1', 'name': '第一幕', 'mode': 'natural', 'fps': 30, 'track': 1, 'start': 0}, ensure_ascii=False)
    glob = '# mw-global:' + json.dumps({'id': 'g1', 'kind': 'marker', 'value': '标记点', 'start': 30, 'frames': 1}, ensure_ascii=False)
    rgl = "\n".join([glob, seq, '[柳在宽]:序列第一句比较长一些用来测试标记对齐。', '[柳在宽]:序列第二句也比较长一些方便检查冲突。', ''])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tA\tNA\tNA\t0\t0"
    fresh(page, rgl=rgl, media="A = Animation()", chars=chars)
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_timeout(200)
    full_tracks(page)
    # 1) 序列片段拖动：向右移动后写回 # mw-sequence start
    seq_clip = page.locator('.clip[data-sequence]').first
    seq_clip.scroll_into_view_if_needed(); page.wait_for_timeout(150)
    before = ev("()=>{const c=document.querySelector('.clip[data-sequence]');return {start:+c.dataset.seqStart,lane:c.closest('.tl-lane')?.dataset.lane};}")
    box = seq_clip.bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    page.mouse.down(); page.mouse.move(box['x'] + box['width'] / 2 + 80, box['y'] + box['height'] / 2, steps=10); page.mouse.up()
    page.wait_for_function("()=>{const l=MW.lines().find(x=>x.includes('# mw-sequence:'));if(!l)return false;return JSON.parse(l.replace(/^.*# mw-sequence:/,'')).start>0;}", timeout=8000)
    seq_line = ev("()=>JSON.parse(MW.lines().find(x=>x.includes('# mw-sequence:')).replace(/^.*# mw-sequence:/,''))")
    assert seq_line['start'] > before['start'], (before, seq_line)
    page.wait_for_timeout(150)
    # 拖完不应误进入序列细调（仍在总览）
    assert ev("()=>document.querySelector('#tlSequenceScope')?.textContent||''") in ('', '收起剧本', '全部展开'), ev("()=>document.querySelector('#tlSequenceScope')?.textContent||''")
    # 2) 全局片段拖动：向右移动后写回 # mw-global start
    glob_clip = page.locator('.clip[data-global-line]').first
    glob_clip.scroll_into_view_if_needed(); page.wait_for_timeout(150)
    gbefore = ev("()=>{const c=document.querySelector('.clip[data-global-line]');return +c.dataset.globalStart;}")
    gb = glob_clip.bounding_box()
    page.mouse.move(gb['x'] + gb['width'] / 2, gb['y'] + gb['height'] / 2)
    page.mouse.down(); page.mouse.move(gb['x'] + gb['width'] / 2 + 90, gb['y'] + gb['height'] / 2, steps=10); page.mouse.up()
    page.wait_for_function("()=>{const l=MW.lines().find(x=>x.includes('# mw-global:'));if(!l)return false;return JSON.parse(l.replace(/^.*# mw-global:/,'')).start>%d;}" % gbefore, timeout=8000)
    glob_line = ev("()=>JSON.parse(MW.lines().find(x=>x.includes('# mw-global:')).replace(/^.*# mw-global:/,''))")
    assert glob_line['start'] > gbefore, (gbefore, glob_line)
    page.wait_for_timeout(150)
    # 3) 总剪辑台：多个标记冲突一次列全，不弹首个错误就停
    src_frames = ev("()=>Math.max(0,MW.S.tl.sequences&&MW.S.tl.sequences[0]?MW.S.tl.sequences[0].sourceFrames:0)")
    assert src_frames >= 20, src_frames
    target_frames = max(60, round(src_frames * 1.2))
    x1, x2 = max(1, round(src_frames * 0.25)), max(2, round(src_frames * 0.5))
    y1, y2 = max(1, round(target_frames * 0.25)), max(2, round(target_frames * 0.5))
    ev("()=>{MW.selectLine(2,{seek:false});}")
    page.locator('#tlSequence').click()
    page.wait_for_selector('#sqForm')
    page.locator('#sqMode').select_option('markers')
    page.locator('#sqFrames').fill('60')
    page.locator('#sqMarkers').fill('重复,20,30\n重复,40,50\n逆序,30,40\n越界,50,90')
    page.locator('#sqPreview').click()
    page.wait_for_function("()=>{const c=document.querySelector('#sqConflicts');return c&&!c.hidden&&c.querySelectorAll('li').length>=4;}", timeout=8000)
    conflicts = ev("()=>[...document.querySelectorAll('#sqConflicts li')].map(x=>x.textContent)")
    joined = '\n'.join(conflicts)
    assert '冲突清单' in ev("()=>document.querySelector('#sqConflicts').textContent") and '重复' in joined and '未递增' in joined and '超出目标长度' in joined, conflicts
    assert ev("()=>document.querySelector('#sqApply').disabled") is True
    # 修正为合法多标记后再预览：冲突清空、允许应用
    page.locator('#sqMarkers').fill('登场,%d,%d\n转身,%d,%d' % (x1, y1, x2, y2))
    page.locator('#sqFrames').fill(str(target_frames))
    page.locator('#sqPreview').click()
    page.wait_for_function("()=>!document.querySelector('#sqApply').disabled&&document.querySelector('#sqConflicts').hidden", timeout=8000)
    result = ev("()=>document.querySelector('#sqResult').textContent")
    assert '帧' in result and '冲突' not in result, result
    ev("()=>{try{MW.Dialogs.close();}catch{}}")
    print('PASS 总剪辑台：序列/全局片段直接拖动写回时间 + 多标记冲突一次列全并修正预览', flush=True)


def test_flash_color_script_and_override(page):
    """闪白颜色代码：剧本行 <fx:fx.flash>:time=(0,30),amount=(1,1),color=... 与覆盖层 fx 颜色都进入 scene.flashColor，增量预览也不丢。"""
    ev = page.evaluate
    fresh(page, rgl='<fx:fx.flash>:time=(0,30),amount=(1,1),color=#ff0000\n[柳在宽]:第一句。\n[柳在宽]:第二句。')
    def state(line=None):
        return ev("""line=>{const s=MW.S.tl.segments.find(x=>line?x.line===line:x.scene.flash>0);
          return s?{line:s.line,flash:s.scene.flash,color:s.scene.flashColor}:null;}""", line)
    s = state(1)
    assert s and s['flash'] > 0 and s['color'] == '#ff0000', s
    ev("async()=>{await MW.replaceLine(1,'<fx:fx.flash>:time=(0,30),amount=(1,1),color=#00ff00','改闪白颜色');}")
    idle(page)
    s = state(1)
    assert s and s['color'] == '#00ff00', s
    # 覆盖层闪白（检查器效果栈）：改颜色代码应真正应用，而不是沿用旧色或默认暖白
    ev("async()=>{MW.setOv(2,{fx:[{kind:'flash',amount:0.9,color:'#0000ff'}]});await MW.compileNow();}")
    idle(page)
    s = state(2)
    assert s and s['flash'] > 0 and s['color'] == '#0000ff', s
    print('PASS 闪白颜色：剧本颜色代码 + 覆盖层颜色 + 增量预览', flush=True)


def test_pro_timeline_sfx_drag_and_locate(page):
    """专业模式：定位剧本位置不重置滚动、时间轴右键可定位剧本、音效片段可自由拖动改时间/跨句移动。"""
    ev = page.evaluate
    lines = [f'[柳在宽]:第 {i} 句比较长一些用来测试音效拖动。' for i in range(1, 31)] + ['']
    media = "\n".join(["A = Animation()", "提示 = Audio(filepath='@/audio/tip.wav',volume=100)"])
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tA\tNA\tNA\t0\t0"
    fresh(page, rgl='\n'.join(lines), media=media, chars=chars)
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_timeout(200)
    full_tracks(page)
    ev("async()=>{await MW.replaceLine(2,'[柳在宽]:第 2 句比较长一些用来测试音效拖动。{提示}', '加音效');}")
    idle(page)
    # 1) 剧本卡片右键“定位剧本位置”：直接落到源码并高亮整句；切回卡片时不丢原来的滚动位置
    ev("()=>{MW.Editor.setMode('script');MW.selectLine(20,{seek:true});}")
    page.wait_for_timeout(350)
    before = ev("()=>{const l=document.querySelector('#scriptList'),r=l?.querySelector('.srow[data-line=\"20\"]');return {scroll:l?.scrollTop||0,rowTop:r?Math.round(r.getBoundingClientRect().top):-1,listTop:l?Math.round(l.getBoundingClientRect().top):-1}}")
    assert before['scroll'] > 0 and before['rowTop'] >= before['listTop'], before
    page.locator('#scriptList .srow[data-line="20"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot .ctx-item').filter(has_text='定位剧本位置').first.click()
    page.wait_for_function("()=>MW.S.ui.dock==='code' && document.querySelector('#codeGutter .ln.locate')?.textContent==='20'", timeout=6000)
    page.wait_for_timeout(150)
    code = ev("()=>({sel:MW.S.selection.line,band:!document.querySelector('#codeLocateBand').hidden,text:document.querySelector('#codeHighlight span.locate')?.textContent||''})")
    assert code['sel'] == 20 and code['band'] and '第 20 句比较长一些用来测试音效拖动。' in code['text'], code
    ev("()=>{MW.Editor.setMode('script');}")
    page.wait_for_timeout(300)
    after = ev("()=>{const l=document.querySelector('#scriptList'),r=l?.querySelector('.srow[data-line=\"20\"]');const lr=l.getBoundingClientRect(),rr=r.getBoundingClientRect();return {scroll:l.scrollTop,rowTop:Math.round(rr.top),listTop:Math.round(lr.top),listBottom:Math.round(lr.bottom)}}")
    assert after['scroll'] > 0 and after['rowTop'] >= after['listTop'] and after['rowTop'] < after['listBottom'], after
    # 2) 时间轴片段右键“定位剧本位置”：同样落到源码并高亮这一句
    mainclip = page.locator('.tl-lane[data-lane="main"] .clip[data-line="2"]').first
    mainclip.scroll_into_view_if_needed(); page.wait_for_timeout(150)
    mainclip.click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    items = page.locator('#ctxRoot .ctx-item').all_text_contents()
    assert '定位剧本位置' in items, items[:8]
    page.locator('#ctxRoot .ctx-item').filter(has_text='定位剧本位置').first.click()
    page.wait_for_function("()=>MW.S.ui.dock==='code' && document.querySelector('#codeGutter .ln.locate')?.textContent==='2'", timeout=6000)
    assert ev("()=>MW.S.selection.line") == 2
    ev("()=>{MW.Editor.setMode('script');}")
    page.wait_for_timeout(300)
    # 3) 音效片段拖动：本句内拖右改延迟；拖到第 3 句把音效改挂到第 3 句
    sfx = page.locator('.tl-lane[data-lane="sfx"] .clip.sfx[data-line="2"]').first
    sfx.scroll_into_view_if_needed(); page.wait_for_timeout(150)
    sb = sfx.bounding_box()
    page.mouse.move(sb['x'] + sb['width'] / 2, sb['y'] + sb['height'] / 2)
    page.mouse.down(); page.mouse.move(sb['x'] + sb['width'] / 2 + 30, sb['y'] + sb['height'] / 2, steps=6); page.mouse.up()
    page.wait_for_function("()=>{const a=MW.S.doc.rgl.split(String.fromCharCode(10));return (a[1]||'').includes('{提示;')}", timeout=8000)
    first_line = ev("()=>MW.S.doc.rgl.split(String.fromCharCode(10))[1]")
    assert '{提示;' in first_line and '{提示;0}' not in first_line, first_line
    # 第一段拖动会触发整条时间轴重绘，等编译空闲后重新取片段，避免旧节点脱离 DOM。
    sb = centers = None
    for _ in range(12):
        try:
            idle(page)
            sfx = page.locator('.tl-lane[data-lane="sfx"] .clip.sfx').first
            sfx.wait_for(state='attached', timeout=3000)
            sfx.scroll_into_view_if_needed()
            page.wait_for_timeout(120)
            box = sfx.bounding_box()
            geo = ev("()=>{const s=document.querySelector('.tl-lane[data-lane=\"sfx\"] .clip.sfx');const t=document.querySelector('.tl-lane[data-lane=\"main\"] .clip[data-line=\"3\"]');return s&&t?{s:(parseFloat(s.style.left)||0)+(parseFloat(s.style.width)||0)/2,t:(parseFloat(t.style.left)||0)+(parseFloat(t.style.width)||0)/2}:null}")
            if box and box['width'] > 2 and geo:
                sb, centers = box, geo
                break
        except Exception:
            page.wait_for_timeout(160)
    assert sb and centers, '时间轴音效片段重绘后未找到可拖动节点'
    target_x = sb['x'] + sb['width'] / 2 + (centers['t'] - centers['s'])
    page.mouse.move(sb['x'] + sb['width'] / 2, sb['y'] + sb['height'] / 2)
    page.mouse.down(); page.mouse.move(target_x, sb['y'] + sb['height'] / 2, steps=15); page.mouse.up()
    page.wait_for_function("()=>{const a=MW.S.doc.rgl.split(String.fromCharCode(10));return !a[1].includes('{提示')&&(a[2]||'').includes('{提示;')}", timeout=8000)
    moved = ev("()=>MW.S.doc.rgl.split(String.fromCharCode(10)).slice(0,3)")
    assert '{提示;' in moved[2] and '{提示' not in moved[1], moved
    print('PASS 专业模式：定位剧本不重置滚动 + 时间轴右键定位剧本 + 音效片段拖动改延迟/跨句移动', flush=True)


def test_export_cards_and_subtitle_merge(page):
    """导出弹窗精简格式卡，字幕并入视频/PR XML 勾选。"""
    ev = page.evaluate
    ev("async()=>{await MW.replaceProject(()=>MW.api.sample());await MW.compileNow();}")
    idle(page)
    ev("()=>MW.Dialogs.openExport()")
    page.wait_for_selector('#moviePanel:not([hidden])')
    cards = ev("()=>[...document.querySelectorAll('.export-card')].map(x=>x.dataset.fmt)")
    assert cards == ['video', 'xml', 'rgpj', 'json', 'pack'], cards
    removed = ev("""()=>['rgl','rgl-echo','srt','manifest','csv'].filter(id=>document.querySelector('.export-card[data-fmt="'+id+'"]')).length""")
    assert removed == 0, removed
    assert page.locator('#movieSrt').is_visible() and '字幕' in page.locator('#moviePanel').inner_text()
    page.locator('.export-card[data-fmt="xml"]').click()
    page.wait_for_selector('#expXmlOpts:not([hidden])')
    assert page.locator('#expXmlSrt').count() == 1 and not page.locator('#expXmlSrt').is_checked()
    assert '同时导出字幕 SRT' in page.locator('#expXmlOpts').inner_text()
    ev("()=>MW.Dialogs.close()")
    print('PASS 导出弹窗格式卡精简 + 字幕并入视频/PR 工程勾选', flush=True)


def test_preview_autoplay_and_voice_chooser(page):
    """右键预览自动播放本句台词（有语音轨播录音、无语音保持静音）；音源选择弹窗对齐回声工坊布局。"""
    ev = page.evaluate
    chars = ('Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n'
             'NPC\tdefault\tNA\tNA\tAzure::zh-CN-XiaochenNeural:general:1.0:Default\t0\t0\n'
             '柳在宽\tdefault\tNA\tNA\tNA\t0\t0')
    fresh(page, rgl='[柳在宽]:第一句测试。\n[柳在宽]:第二句测试。', chars=chars)
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput:not([readonly])')
    ev("""()=>{
      window.__pvVoice=0; window.__pvAud=0; window.__pvCancel=0;
      const S=MW.StageSound;
      window.__pvOrig={speak:S.speakDialogue,tracks:S.tracks,aud:S.auditionVoice,cancel:S.cancelSpeak,stop:S.stopAudition};
      S.speakDialogue=()=>{window.__pvVoice++;return true;};
      S.cancelSpeak=()=>{window.__pvCancel++;};
      S.stopAudition=()=>{};
      MW.S.sound=true; MW.S.volume=1;
    }""")
    try:
        # 源码区右键预览：无语音的句子保持静音，不触发系统朗读
        page.locator('#rglInput').click(button='right', position={'x': 80, 'y': 22})
        page.wait_for_selector('#rglCtxMenu:not([hidden])')
        page.locator('#rglCtxMenu .rgl-ctx-preview').click()
        page.wait_for_selector('#rglLinePreview:not([hidden])')
        assert ev('window.__pvVoice') == 0 and ev('window.__pvAud') == 0, ev('[window.__pvVoice,window.__pvAud]')
        page.keyboard.press('Escape'); page.wait_for_timeout(100)
        # 专业模式卡片右键预览：同样不发声
        ev("async()=>{await MW.setMode('pro');await MW.compileNow();}")
        page.wait_for_selector('#scriptList .srow[data-line="1"]')
        page.locator('#scriptList .srow[data-line="1"]').click(button='right')
        page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
        page.locator('#ctxRoot .ctx-item').filter(has_text='预览第 1 行画面').click()
        page.wait_for_selector('#rglLinePreview:not([hidden])')
        assert ev('window.__pvVoice') == 0 and ev('window.__pvAud') == 0, ev('[window.__pvVoice,window.__pvAud]')
        ev("()=>MW.Stage.hideLinePreview()")
        # 有录音轨时播录音
        ev("""()=>{
          const S=MW.StageSound;
          S.tracks=()=>Object.assign([{voice:true,name:'录音'}],{noSpeech:false});
          S.auditionVoice=async()=>{window.__pvAud++;};
        }""")
        page.locator('#scriptList .srow[data-line="2"]').click(button='right')
        page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
        page.locator('#ctxRoot .ctx-item').filter(has_text='预览第 2 行画面').click()
        page.wait_for_selector('#rglLinePreview:not([hidden])')
        assert ev('window.__pvAud') == 1 and ev('window.__pvVoice') == 0, ev('[window.__pvAud,window.__pvVoice]')
        ev("()=>MW.Stage.hideLinePreview()")
        assert ev('window.__pvCancel') >= 1, ev('window.__pvCancel')
    finally:
        ev("""()=>{const S=MW.StageSound,o=window.__pvOrig;if(!o)return;
          S.speakDialogue=o.speak;S.tracks=o.tracks;S.auditionVoice=o.aud;S.cancelSpeak=o.cancel;S.stopAudition=o.stop;}""")
    # 音源选择弹窗：对齐回声工坊布局与交互
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();}")
    page.wait_for_timeout(300)
    ev("()=>MWEcho.debug.openVoice('NPC','default')")
    page.wait_for_selector('.en-vc-dlg')
    page.wait_for_timeout(120)
    info = ev("""()=>{
      const d=document.querySelector('.en-vc-dlg'), r=d.getBoundingClientRect();
      const tabs=[...d.querySelectorAll('[data-vc-svc]')].map(b=>({t:b.textContent.trim(),on:b.classList.contains('on')}));
      const active=d.querySelector('.en-vc-tab:not([hidden])');
      const labels=[...active.querySelectorAll('.en-vc-label')].map(x=>({t:x.textContent.trim(),h:x.getBoundingClientRect().height,ws:getComputedStyle(x).whiteSpace}));
      const sel=active.querySelector('[data-vc-voice]').getBoundingClientRect();
      const btns=[...d.querySelectorAll('.en-vc-foot button')].map(b=>Math.round(b.getBoundingClientRect().width));
      return {r:{w:r.width,h:r.height,x:r.x,y:r.y},tabs,active:active.dataset.vcTab,labels,selW:sel.width,selH:sel.height,btns,text:d.querySelector('[data-vc-sample]').value};
    }""")
    assert info['tabs'] == [{'t': '阿里云', 'on': False}, {'t': '微软Azure', 'on': True}, {'t': '腾讯云', 'on': False}, {'t': '节奏音', 'on': False}, {'t': '系统', 'on': False}], info['tabs']
    assert info['active'] == 'Azure' and info['selW'] >= 200 and info['selH'] >= 28, info
    assert all(l['ws'] == 'nowrap' and l['h'] <= 22 for l in info['labels']), info['labels']
    assert len(info['btns']) == 4 and max(info['btns']) - min(info['btns']) <= 1 and min(info['btns']) >= 80, info['btns']
    assert '在这里输入' in info['text'] and info['r']['w'] <= 660, info
    page.locator('.en-vc-dlg [data-vc-svc="Aliyun"]').click()
    assert ev("()=>document.querySelector('.en-vc-tab:not([hidden])').dataset.vcTab") == 'Aliyun'
    assert ev("()=>document.querySelector('.en-vc-tab:not([hidden]) [data-vc-voice]').options.length") > 50
    page.locator('.en-vc-dlg [data-vc-svc="System"]').click()
    disabled = ev("""()=>{const t=document.querySelector('.en-vc-tab:not([hidden])');return [...t.querySelectorAll('[data-vc-rate],[data-vc-pitch],[data-vc-rate-num],[data-vc-pitch-num]')].every(x=>x.disabled);}""")
    assert disabled, '系统音源应禁用语速/语调'
    page.locator('.en-vc-dlg [data-vc-svc="Azure"]').click()
    az = ev("""()=>{const t=document.querySelector('.en-vc-tab:not([hidden])');return {style:!!t.querySelector('[data-vc-style]'),degree:!!t.querySelector('[data-vc-degree]'),role:!!t.querySelector('[data-vc-role]')};}""")
    assert az == {'style': True, 'degree': True, 'role': True}, az
    chosen = ev("""()=>{const s=document.querySelector('.en-vc-tab:not([hidden]) [data-vc-voice]');s.selectedIndex=1;s.dispatchEvent(new Event('change',{bubbles:true}));return s.value;}""")
    assert chosen and ev("()=>document.querySelector('.en-vc-tab:not([hidden]) [data-vc-key]').textContent") == chosen
    page.locator('.en-vc-dlg [data-vc-ok]').click()
    page.wait_for_function("()=>!document.querySelector('.en-vc-dlg')")
    assert ev("()=>MW.S.doc.chars").split('\n')[1].split('\t')[4] == 'Azure::' + chosen + ':general:1.0:Default'
    print('PASS 右键预览自动播放本句台词 + 音源选择弹窗布局/页签/Azure 写回', flush=True)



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
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                test_avg_and_labels(page)
                test_pro_cards_and_theme(page)
                test_library_replace(page)
                test_timeline_selection_and_cut(page)
                test_video_split(page)
                test_superkey(page)
                test_bgm_fade_effect(page)
                test_bgm_global_crossfade_preview(page)
                test_video_asset_rename_and_superkey(page)
                test_video_list_hides_exported_outputs(page, projects)
                test_script_interactions(page)
                test_viewport_stability(page)
                test_sound_magic(page)
                test_sound_headers(page)
                test_sound_syntax_multilang_and_tab(page)
                test_builtin_audio_and_normal_keys(page)
                test_default_diff_rename_guard(page)
                test_bgm_preview_alignment(page)
                test_follow_playback(page)
                test_avg_source_gap_drag_toolbar(page)
                test_sound_magician_audio_library(page)
                test_emprojects_save(page)
                test_episode_script_menu(page)
                test_complete_emprojects_bundle(page)
                test_emprojects_shared_assets_and_compression(page)
                test_emprojects_save_after_episode_switch(page)
                test_avg_shared_cards_and_interactions(page)
                test_normal_char_page_echo_alignment(page)
                test_inline_property_edit_and_audio_formats(page)
                test_media_toolbar_filter_controls(page)
                test_builtin_file_explorer(page)
                test_drag_import_media_validation(page)
                test_pro_template_controls_and_slot_bindings(page)
                test_builtin_story_presets_and_templates(page)
                test_perf_mini_timeline_drag(page)
                test_script_progress_bar_and_tlhead_scrollbar(page)
                test_pro_sequence_drag_and_conflicts(page)
                test_pro_timeline_sfx_drag_and_locate(page)
                test_fx_target_and_tab(page)
                test_flash_color_script_and_override(page)
                test_export_cards_and_subtitle_merge(page)
                test_xml_track_selection(page)
                test_preview_autoplay_and_voice_chooser(page)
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

