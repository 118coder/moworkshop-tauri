# -*- coding: utf-8 -*-
"""2026-12-21 第十二轮回归：
1) 同一视频可在不同时间重复插入/拖入（整屏视频按播放头准确落位，不甩到时间轴末尾）；
2) PR 式时间轴快捷键：Ctrl+K 添加编辑点（无选中也能切播放头下片段，点击片段不移动播放头）、Ctrl+Shift+K 多轨全切；
3) Alt 拖拽复制片段并移动（原片段保留）、Ctrl+C / Ctrl+V 复制粘贴到播放头；
4) S 吸附、+/- 缩放、Ctrl+Shift+P 全局搜索、Ctrl+K 不再抢占命令面板。
隔离临时服务 / 临时工程 / 本机 Edge；用 MW_TEST_SERVER / MW_TEST_FRONTEND 指定当前版本。
"""
import json, os, socket, subprocess, tempfile, time, traceback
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


def start_server(projects):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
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
    page.wait_for_timeout(180)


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
    btn = page.locator('#tlModeSeg button[data-tl="pro"]')
    if btn.count():
        btn.click()
    page.wait_for_function("()=>MW.S.ui.timelineMode==='pro'")
    page.wait_for_timeout(120)


def video_cues(page):
    return page.evaluate("()=>(MW.S.tl.cues||[]).filter(c=>c.kind==='video').map(c=>({line:c.line,start:c.start,frames:c.frames,mode:c.params&&c.params.mode,src:c.params&&c.params.src}))")


def add_dialog(page, frame, mode='video.play', sec=60, source='@builtin/impact.webm'):
    page.evaluate("(f)=>MW.seekFrame(f,{select:false})", frame)
    page.evaluate("(m)=>MW.Timeline.openAddVideo(m,'%s')" % source, mode)
    page.wait_for_selector('#vdOk')
    page.locator(f'[data-vmode="{mode}"]').click()
    page.locator('#vdSec').fill(str(sec))
    page.locator('#vdOk').click()
    page.wait_for_function("()=>!document.querySelector('#modalRoot.open')", timeout=10000)
    idle(page)


def test_video_same_source_twice(page):
    """同一视频可以重复插入：整屏视频按播放头 0:30 和 25:00 各落一段，不再甩到时间轴末尾。"""
    ev = page.evaluate
    rgl = "<background>:white\n[小白]:开头一句。\n<wait>:46800\n[小白]:结尾一句。"
    fresh(page, rgl=rgl)
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();}")
    idle(page)
    base_total = ev("()=>MW.S.tl.totalFrames")
    add_dialog(page, 900, 'video.play', 60)
    add_dialog(page, 45000, 'video.play', 60)
    cues = video_cues(page)
    play = [c for c in cues if c['mode'] == 'play']
    assert len(play) == 2, cues
    starts = sorted(c['start'] for c in play)
    assert starts == [900, 45000], play
    assert all(c['frames'] == 1800 and c['src'] == '@builtin/impact.webm' for c in play), play
    assert len({c['line'] for c in play}) == 2, play
    assert ev("()=>MW.S.tl.totalFrames") == base_total, '整屏视频插在等待段内应占用原时段，不应把后面内容甩到末尾'
    assert ev("()=>MW.lines().filter(l=>l.startsWith('<fx:video.play>')).length") == 2
    # 再从素材库拖入同一视频（背景视频）两次：0:30 与 25:00 各一段
    fresh(page, rgl=rgl)
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();MW.Timeline.setZoom(0.1);MW.Timeline.render();}")
    idle(page)
    def drop(frame):
        ev("""(frame)=>{
          const sc=document.querySelector('#tlScroll'), ct=document.querySelector('#tlContent');
          const fps=MW.S.tl.fps, zoom=MW.Timeline.zoom, rect=ct.getBoundingClientRect();
          const x=rect.left + frame*zoom/fps, y=sc.getBoundingClientRect().top+60;
          const dt=new DataTransfer();
          dt.setData('application/x-mw-asset',JSON.stringify({kind:'video',name:'impact.webm',path:'@builtin/impact.webm'}));
          sc.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
          sc.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y}));
        }""", frame)
        idle(page)
    drop(900)
    drop(45000)
    bg = [c for c in video_cues(page) if c['mode'] == 'bg']
    assert sorted(c['start'] for c in bg) == [900, 45000], bg
    assert len({c['line'] for c in bg}) == 2 and all(c['src'] == '@builtin/impact.webm' for c in bg), bg
    print('PASS 同一视频重复插入：整屏视频按 0:30 / 25:00 落位；背景视频可重复拖入', flush=True)


def test_pr_add_edit_shortcuts(page):
    """PR 式添加编辑点：Ctrl+K 在无选中时切播放头下片段；点击片段不移动播放头；Ctrl+Shift+K 多轨全切。"""
    ev = page.evaluate
    rgl = '<background>:white\n<fx:video.bg>:time=(0,90),volume=(0,0),src=@builtin/impact.webm,loop=1\n[小白]:这是一个用来测试多轨裁切的台词内容。'
    fresh(page, rgl=rgl)
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();MW.Timeline.setZoom(100);MW.seekFrame(20,{select:false});MW.Timeline.render();}")
    idle(page)
    ev("()=>{if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();}")
    page.keyboard.press('Control+K')
    page.wait_for_timeout(1000)
    idle(page)
    data = ev("()=>({lines:MW.lines(),vids:(MW.S.tl.cues||[]).filter(c=>c.kind==='video').map(c=>({line:c.line,start:c.start,frames:c.frames})),cmdk:!!document.querySelector('#cmdkRoot #gsInput'),stmts:(MW.S.tl.stmts||[]).filter(s=>s.frames>0&&s.track===0).map(s=>({line:s.line,start:s.start,frames:s.frames}))})")
    assert not data['cmdk'], '专业模式 Ctrl+K 不应再被全局搜索/命令面板抢走'
    assert len(data['vids']) == 2 and sorted(v['start'] for v in data['vids']) == [0, 20], data
    assert sum(1 for l in data['lines'] if l.startswith('[小白]:')) == 2, data['lines']
    assert any('这是' == l.split(':', 1)[1] for l in data['lines'] if l.startswith('[小白]:')), data['lines']

    # 选中片段后：点击片段不移动播放头，Ctrl+K 只切选中片段
    fresh(page, rgl='<background>:white\n[小白]:第一句需要裁切的测试台词内容。\n[小白]:第二句。')
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();MW.Timeline.setZoom(100);MW.seekFrame(12,{select:false});}")
    idle(page)
    clip = page.locator('#tlLanes .tl-lane[data-lane="main"] .clip[data-line="2"]').first
    clip.scroll_into_view_if_needed(); clip.click(); page.wait_for_timeout(200)
    assert ev("()=>Math.round(MW.S.time)") == 12, '点选片段不应把播放头拉回片段开头'
    page.keyboard.press('Control+K'); page.wait_for_timeout(800)
    idle(page)
    data2 = ev("()=>({n:MW.lines().length,lines:MW.lines(),cmdk:!!document.querySelector('#cmdkRoot #gsInput')})")
    assert not data2['cmdk'] and data2['n'] == 4, data2
    body1 = data2['lines'][1].split(':', 1)[1]; body2 = data2['lines'][2].split(':', 1)[1]
    assert body1 and body2 and body1 + body2 == '第一句需要裁切的测试台词内容。', data2['lines']
    # Ctrl+Shift+K：即使有选中片段也强制切播放头下所有轨
    fresh(page, rgl='<background>:white\n<fx:video.bg>:time=(0,90),volume=(0,0),src=@builtin/impact.webm,loop=1\n[小白]:多轨全切测试台词内容。')
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();MW.Timeline.setZoom(100);MW.seekFrame(20,{select:false});MW.Timeline.render();}")
    idle(page)
    page.locator('#tlLanes .tl-lane[data-lane="video"] .clip').first.click()
    page.keyboard.press('Control+Shift+K'); page.wait_for_timeout(1000)
    idle(page)
    data3 = ev("()=>({vids:(MW.S.tl.cues||[]).filter(c=>c.kind==='video').map(c=>({start:c.start,frames:c.frames})),dialog:MW.lines().filter(l=>l.startsWith('[小白]:')).length})")
    assert sorted(v['start'] for v in data3['vids']) == [0, 20] and data3['dialog'] == 2, data3
    print('PASS PR 添加编辑点：Ctrl+K 按播放头裁切（无选中也可用）、点击片段不跳播放头、Ctrl+Shift+K 多轨全切', flush=True)


def test_alt_drag_copy_and_clipboard(page):
    """Alt 拖拽复制片段并移动（原片段保留）；Ctrl+C / Ctrl+V 粘贴到播放头；S / 缩放快捷键。"""
    ev = page.evaluate
    fresh(page, rgl='<background>:white\n<fx:video.bg>:time=(0,90),volume=(0,0),src=@builtin/impact.webm,loop=1\n[小白]:视频拖拽复制测试台词。')
    full_tracks(page)
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();MW.Timeline.setZoom(100);MW.S.ui.snap=false;}")
    idle(page)
    clip = page.locator('#tlLanes .tl-lane[data-lane="video"] .clip').first
    clip.scroll_into_view_if_needed(); box = clip.bounding_box()
    cx, cy = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(cx, cy); page.keyboard.down('Alt'); page.mouse.down()
    page.mouse.move(cx + 100, cy, steps=8); page.mouse.up(); page.keyboard.up('Alt')
    page.wait_for_timeout(1000); idle(page)
    data = ev("()=>({lines:MW.lines(),cues:(MW.S.tl.cues||[]).filter(c=>c.kind==='video').map(c=>({line:c.line,start:c.start,frames:c.frames}))})")
    cues = data['cues']
    assert len(cues) == 2 and sorted(c['start'] for c in cues) == [0, 30], data
    assert all(c['frames'] == 90 for c in cues), data
    assert sum(1 for l in data['lines'] if l.startswith('<fx:video.bg>')) == 2, data['lines']
    # Ctrl+C / Ctrl+V：复制视频片段，粘贴到播放头 45 帧
    clip = page.locator('#tlLanes .tl-lane[data-lane="video"] .clip').first
    clip.scroll_into_view_if_needed()
    # 复制出来的第二段和原片段在时间上有重叠；点原片段左侧露出的区域。
    clip.click(position={'x': 10, 'y': 10}); page.wait_for_timeout(180)
    page.keyboard.press('Control+C'); ev("()=>MW.seekFrame(45,{select:false})"); page.wait_for_timeout(120)
    page.keyboard.press('Control+V'); page.wait_for_timeout(1000); idle(page)
    data2 = ev("()=>({lines:MW.lines(),cues:(MW.S.tl.cues||[]).filter(c=>c.kind==='video').map(c=>({line:c.line,start:c.start,frames:c.frames}))})")
    assert sorted(c['start'] for c in data2['cues']) == [0, 30, 45], data2
    assert sum(1 for l in data2['lines'] if l.startswith('<fx:video.bg>')) == 3, data2['lines']
    # 快捷键：S 切换吸附；+ / - 缩放；\ 适应全片
    before = ev("()=>({snap:MW.S.ui.snap,zoom:MW.Timeline.zoom})")
    page.click('#tlScroll', position={'x': 120, 'y': 20})
    page.keyboard.press('s'); page.wait_for_timeout(200)
    after_snap = ev("()=>MW.S.ui.snap")
    assert after_snap is (not before['snap']), (before, after_snap)
    ev("()=>MW.Timeline.setZoom(100)")
    page.keyboard.press('+'); page.wait_for_timeout(200)
    zoom_in = ev("()=>MW.Timeline.zoom")
    page.keyboard.press('-'); page.wait_for_timeout(200)
    zoom_out = ev("()=>MW.Timeline.zoom")
    assert zoom_in > 100 and zoom_out < zoom_in, (zoom_in, zoom_out)
    page.keyboard.press('\\'); page.wait_for_timeout(200)
    assert ev("()=>MW.Timeline.zoom") != 100, '反斜杠应适应全片缩放'
    print('PASS Alt 拖拽复制并移动（原片段保留）+ Ctrl+C/V 粘贴 + S 吸附 + +/-/反斜杠缩放', flush=True)


def test_global_search_shortcut_moved(page):
    """专业模式 Ctrl+K 归时间轴；Ctrl+Shift+P 打开全局搜索/命令面板。"""
    ev = page.evaluate
    fresh(page, rgl='<background>:white\n[小白]:快捷键迁移测试台词。')
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();MW.Timeline.setZoom(100);MW.seekFrame(10,{select:false});}")
    idle(page)
    ev("()=>{if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();}")
    page.keyboard.press('Control+Shift+P')
    page.wait_for_selector('#cmdkRoot #gsInput', timeout=5000)
    page.keyboard.press('Escape')
    page.wait_for_function("()=>!document.querySelector('#cmdkRoot #gsInput')", timeout=5000)
    print('PASS 快捷键迁移：Ctrl+Shift+P 打开全局搜索，Ctrl+K 留给时间轴添加编辑点', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round12-', dir=TMP) as projects:
        proc, url = start_server(projects)
        results = []
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1600, 'height': 900})
                page_errors = []
                page.on('pageerror', lambda e: page_errors.append(str(e)))
                page.set_default_timeout(15000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                idle(page)
                tests = [
                    ('test_video_same_source_twice', lambda: test_video_same_source_twice(page)),
                    ('test_pr_add_edit_shortcuts', lambda: test_pr_add_edit_shortcuts(page)),
                    ('test_alt_drag_copy_and_clipboard', lambda: test_alt_drag_copy_and_clipboard(page)),
                    ('test_global_search_shortcut_moved', lambda: test_global_search_shortcut_moved(page)),
                ]
                for name, fn in tests:
                    try:
                        fn()
                        results.append((name, None))
                    except Exception:
                        err = traceback.format_exc()
                        results.append((name, err))
                        print('FAIL', name, '\n' + err, flush=True)
                        try:
                            page.screenshot(path=str(REPORT / f'round12-{name}.png'))
                        except Exception:
                            pass
                        try:
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.Dialogs.close();}catch{}await MW.setMode('pro');MW.Editor.setMode('script');}")
                        except Exception:
                            pass
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()
        failed = [n for n, e in results if e]
        (REPORT / 'round12.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round12: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
