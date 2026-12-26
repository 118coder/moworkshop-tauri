# -*- coding: utf-8 -*-
"""剧本卡片列表滚动/空行间隙 + PR 导出一致性回归。"""
import json, os, re, socket, subprocess, tempfile, time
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
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n小白\tdefault\tNA\tNA\tNA\t0\t0"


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


def fresh(page, rgl, media='', chars=CHARS):
    page.evaluate("""async ({rgl,media,chars})=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      d.rgl=rgl; d.media=media; d.chars=chars; d.overrides.lines={};
      MW.S.localBundle=null; MW.S.source=null; MW.S.episodes=[];
      await MW.compileNow();
    }""", {'rgl': rgl, 'media': media, 'chars': chars})
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=10000)
    page.wait_for_timeout(180)


def test_scroll_gap(page):
    """空行不渲染成空隙；拖动滚动条到中间不能跳到最底部。"""
    dialogs = [f'[小白]:第 {i} 句测试文本，内容稍微长一点用来产生多行卡片高度差异，确保清单在滚动测量高度时不会跳位。' for i in range(1, 161)]
    rgl = '\n'.join(dialogs[:50] + ['', '', ''] + dialogs[50:])
    fresh(page, rgl)
    page.evaluate("""async()=>{
      await MW.setMode('pro'); await MW.compileNow();
      try{MW.Dialogs.close();}catch{}
      MW.S.ui.dock='script'; MW.Editor.setMode('script'); MW.Editor.render({soft:false});
      const l=document.querySelector('#scriptList'); l.scrollTop=0;
    }""")
    page.wait_for_timeout(250)
    info = page.evaluate("""()=>{
      const l=document.querySelector('#scriptList');
      const r=l.getBoundingClientRect();
      return {rect:{x:r.x,y:r.y,w:r.width,h:r.height}, cw:l.clientWidth, ow:l.offsetWidth,
        sh:l.scrollHeight, ch:l.clientHeight,
        blanks:[...l.querySelectorAll('.srow.blank')].map(x=>x.dataset.line),
        r50:l.querySelector('.srow[data-line="50"]')?.getBoundingClientRect().bottom,
        r54:l.querySelector('.srow[data-line="54"]')?.getBoundingClientRect().top};
    }""")
    assert info['ow'] > info['cw'], '需要真实滚动条才能验证拖动回归'
    assert info['blanks'] == [], f'普通空行不应渲染成卡片空隙：{info["blanks"]}'
    assert info['r50'] is not None and info['r54'] is not None
    assert info['r54'] - info['r50'] <= 14, ('空行处不应留下大间隙', info['r54'] - info['r50'])

    rect = info['rect']
    sx = rect['x'] + rect['w'] - (info['ow'] - info['cw']) / 2
    max_scroll = info['sh'] - info['ch']
    page.mouse.move(sx, rect['y'] + 12)
    page.mouse.down()
    snap = {}
    for frac in (0.25, 0.5, 0.75):
        page.mouse.move(sx, rect['y'] + rect['h'] * frac, steps=3)
        page.wait_for_timeout(90)
        snap[frac] = page.evaluate("()=>{const l=document.querySelector('#scriptList');return {top:l.scrollTop,h:l.scrollHeight};}")
    page.mouse.up()
    assert snap[0.25]['top'] < max_scroll * 0.6, ('拖到 25% 不应跳到最底', snap)
    assert snap[0.5]['top'] < max_scroll * 0.85, ('拖到 50% 不应跳到最底', snap)
    assert snap[0.5]['top'] > snap[0.25]['top'] + 50, snap
    assert snap[0.75]['top'] > snap[0.5]['top'] + 50, snap
    print('PASS 剧本列表：空行不占位、真实滚动条拖动保持位置不跳底', flush=True)


def test_pr_export_name_and_text_assets(page, projects):
    """当前剧本名进入 XML 文件名，文字轨占位替换为真实 PNG。"""
    media = (
        "正文 = Text(fontsize=30,line_limit=20)\n"
        "地点 = Bubble(filepath='@/bg/loc.png',Main_Text=正文,pos=(10,10))\n"
        "对白 = Bubble(filepath='@/bg/dlg.png',Main_Text=正文,pos=(100,600))\n"
    )
    chars = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n小白\tdefault\tNA\t对白\tNA\t0\t0"
    fresh(page, '<background>:white\n<bubble>:地点("","测试地点")\n[小白]:测试对白内容', media=media, chars=chars)
    xml_path = None
    try:
        out = page.evaluate("""async (projects)=>{
          const d=MW.S.doc;
          d.meta.name='札幌';
          MW.S.localBundle={name:'札幌',path:'',episode:'第三期',episodes:['第一期','第二期','第三期']};
          MW.S.source=null;
          window.__origNative={isNative:MW.native.isNative,pickSaveFile:MW.native.pickSaveFile};
          MW.native.isNative=()=>true;
          MW.native.pickSaveFile=async(opts)=>projects.replace(/\\\\/g,'/')+'/'+opts.defaultName;
          try{MW.Dialogs.close();}catch{}
          MW.Dialogs.openExport('xml');
          await new Promise(r=>setTimeout(r,180));
          document.querySelector('#expRun').click();
          const t0=Date.now();
          while(Date.now()-t0<45000){
            await new Promise(r=>setTimeout(r,150));
            const step=document.querySelector('#expStep')?.textContent||'';
            const log=document.querySelector('#expLog')?.textContent||'';
            if(step==='完成'||step==='失败') return {step,log,ep:MW.currentEpisode()};
          }
          return {step:'timeout',log:document.querySelector('#expLog')?.textContent||'',ep:MW.currentEpisode()};
        }""", str(projects))
        assert out['ep'] == '第三期', out
        assert out['step'] == '完成', out
        assert '文字轨图片' in out['log'], out['log']
        xmls = sorted(Path(projects).glob('札幌-第三期-*.xml'))
        assert xmls, out['log']
        xml_path = xmls[0]
        assert re.fullmatch(r'札幌-第三期-\d{8}-\d{6}\.xml', xml_path.name), xml_path.name
        xml = xml_path.read_text(encoding='utf-8')
        assert 'mw-text://' not in xml, 'XML 不应残留 mw-text 占位'
        assert '<name>札幌-第三期-' in xml, '序列名应与文件名主干一致'
        text_dir = xml_path.with_name(xml_path.stem + '_text')
        pngs = sorted(text_dir.glob('auto_TX_*.png'))
        assert pngs, '应生成文字 PNG 目录'
        assert pngs[0].read_bytes()[:8] == b'\x89PNG\r\n\x1a\n' and pngs[0].stat().st_size > 300
        assert 'auto_TX_' in xml and '_text/' in xml.replace('\\', '/')
    finally:
        page.evaluate("""()=>{try{MW.Dialogs.close();}catch{}
          if(window.__origNative){MW.native.isNative=window.__origNative.isNative;MW.native.pickSaveFile=window.__origNative.pickSaveFile;delete window.__origNative;}
          MW.S.localBundle=null;}""")
    print('PASS PR 导出：文件名=项目-当前剧本-时间，文字轨 PNG 落盘并替换占位', flush=True)


def run():
    with tempfile.TemporaryDirectory(prefix='scrollgap-', dir=TMP) as projects:
        proc, url = start_server(projects)
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True, ignore_default_args=['--hide-scrollbars'])
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(15000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1')")
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                test_scroll_gap(page)
                test_pr_export_name_and_text_assets(page, projects)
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
