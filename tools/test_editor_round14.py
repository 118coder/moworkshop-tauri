# -*- coding: utf-8 -*-
"""2026-12-22 第十四轮回归：
1) 「打开工程文件」入口同时支持摸工坊 .emprojects 与回声工坊 .rgpj，按内容自动识别，
   不再把 .emprojects 当 UTF-8 文本读取而报 stream did not contain valid UTF-8；
2) 拖拽打开：把 .emprojects / .rgpj 拖进窗口，顶部提示松开，自动识别工程类型并询问「要现在打开吗」，
   取消不改当前工程，确认后在首页或编辑器里打开为本地工程（带未保存改动提醒），非工程文件不抢占拖拽。
隔离临时服务 / 临时工程 / 本机 Edge；用 MW_TEST_SERVER / MW_TEST_FRONTEND 指定当前版本。
"""
import base64, json, os, socket, subprocess, tempfile, time, traceback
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
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n小白\tdefault\tNA\tNA\tNA\t0\t0"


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
      d.overrides.markers=[];
      await MW.compileNow();
    }""", {'rgl': rgl, 'media': media, 'chars': chars})
    idle(page)


def actual_project_path(projects, saved):
    p = Path(saved.get('path') or '')
    if p.is_file():
        return p
    return Path(projects) / (str(saved['name']) + '.emprojects')


DRAG_JS = """({name,b64,type})=>{
  const bin=atob(b64); const u8=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
  const file=new File([u8],name,{type:type||'application/octet-stream'});
  const dt=new DataTransfer(); dt.items.add(file);
  const mk=(evType)=>{
    let ev;
    try{ ev=new DragEvent(evType,{bubbles:true,cancelable:true,dataTransfer:dt}); }
    catch(e){ ev=new Event(evType,{bubbles:true,cancelable:true}); }
    if(!ev.dataTransfer){ try{ Object.defineProperty(ev,'dataTransfer',{value:dt}); }catch(e){} }
    return ev;
  };
  const target=document.querySelector('#stageShell')||document.body;
  target.dispatchEvent(mk('dragenter'));
  target.dispatchEvent(mk('dragover'));
  const ov=document.querySelector('#mwDropOpenOverlay');
  return {display:ov?getComputedStyle(ov).display:'', title:document.querySelector('#mwDropOpenTitle')?.textContent||'',
    sub:document.querySelector('#mwDropOpenSub')?.textContent||''};
}"""
DROP_JS = """({name,b64})=>{
  const bin=atob(b64); const u8=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
  const file=new File([u8],name,{type:'application/octet-stream'});
  const dt=new DataTransfer(); dt.items.add(file);
  let ev;
  try{ ev=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}); }
  catch(e){ ev=new Event('drop',{bubbles:true,cancelable:true}); }
  if(!ev.dataTransfer){ try{ Object.defineProperty(ev,'dataTransfer',{value:dt}); }catch(e){} }
  const target=document.querySelector('#stageShell')||document.body;
  target.dispatchEvent(ev);
  return true;
}"""


def wait_confirm(page):
    page.wait_for_selector('#nativeDialogRoot .nd-box', timeout=8000)
    return page.evaluate("()=>document.querySelector('#nativeDialogRoot .nd-msg')?.textContent||''")


def click_confirm(page, ok):
    page.evaluate("(ok)=>{const b=document.querySelector(`#nativeDialogRoot [data-r=\"${ok?1:0}\"]`);if(b)b.click();}", ok)
    page.wait_for_function('()=>!document.querySelector("#nativeDialogRoot .nd-box")', timeout=5000)


def wait_drop_idle(page):
    page.wait_for_function('()=>!MW.DropOpen || MW.DropOpen.busy===false', timeout=20000)
    idle(page)


def test_open_dialog_accepts_both(page, projects):
    """「打开工程文件」同时能打开 .emprojects 与 .rgpj：不再误报 UTF-8 错误，且都保留正确来源。"""
    ev = page.evaluate
    fresh(page, rgl='[小白]:摸工坊工程打开测试内容。', chars=CHARS)
    saved = ev("async()=>{const r=await MW.saveProject(true,'打开测试工程');return {name:r.name,path:r.path};}")
    em_path = actual_project_path(projects, saved)
    assert em_path.is_file(), f'.emprojects 未生成：{em_path}'

    fresh(page, rgl='[小白]:回声工坊工程打开测试内容。', chars=CHARS)
    rg = ev("async()=>{const r=await MW.api.exportDoc(MW.S.doc,'rgpj');return {content:r.content,filename:r.filename};}")
    rg_path = TMP / '回声打开测试.rgpj'
    rg_path.write_text(rg['content'], encoding='utf-8')

    # 对话框文案不再只写 .rgpj，明确两种格式都支持
    ev("()=>MW.Dialogs.openRgpj()")
    page.wait_for_selector('#modalRoot.open')
    head = ev("""()=>({title:document.querySelector('#modalTitle')?.textContent||'',
      body:document.querySelector('#modalRoot .modal-body')?.textContent||''})""")
    assert head['title'] == '打开工程文件', head
    assert '.emprojects' in head['body'] and '.rgpj' in head['body'], head
    assert '打开回声工坊工程' not in head['title'], head

    # 用路径读取 .emprojects：识别剧集并真正打开，不再出现 stream did not contain valid UTF-8
    ev("(p)=>{const el=document.querySelector('#rgpjPath');el.value=p;el.dispatchEvent(new Event('input'));}", str(em_path))
    ev("()=>document.querySelector('#rgpjList').click()")
    page.wait_for_function("()=>document.querySelectorAll('#rgpjEps [data-ep]').length>0", timeout=8000)
    err = ev("()=>{const e=document.querySelector('#rgpjErr');return e&&!e.hidden?e.textContent:'';}")
    assert not err, err
    ev("()=>document.querySelector('#rgpjOpen').click()")
    page.wait_for_function("()=>!document.querySelector('#modalRoot.open') && MW.S.doc && MW.S.doc.rgl.includes('摸工坊工程打开测试内容')", timeout=12000)
    idle(page)
    st = ev("""()=>({rgl:MW.S.doc.rgl,source:MW.S.source?MW.S.source.kind:null,
      bundle:MW.S.localBundle?{name:MW.S.localBundle.name,path:MW.S.localBundle.path,episodes:MW.S.localBundle.episodes}:null,
      episodes:MW.S.episodes||[]})""")
    assert st['source'] is None and st['bundle'] and st['bundle']['name'] == saved['name'], st
    assert st['bundle']['path'].endswith('.emprojects') and len(st['episodes']) >= 1, st

    # 用路径打开 .rgpj：仍按回声工程来源打开
    ev("()=>MW.Dialogs.openRgpj()")
    page.wait_for_selector('#modalRoot.open')
    ev("(p)=>{const el=document.querySelector('#rgpjPath');el.value=p;el.dispatchEvent(new Event('input'));}", str(rg_path))
    ev("()=>document.querySelector('#rgpjOpen').click()")
    page.wait_for_function("()=>!document.querySelector('#modalRoot.open') && MW.S.doc && MW.S.doc.rgl.includes('回声工坊工程打开测试内容')", timeout=12000)
    idle(page)
    st2 = ev("()=>({rgl:MW.S.doc.rgl,source:MW.S.source?MW.S.source.kind:null,path:MW.S.source?.path||''})")
    assert st2['source'] == 'rgpj' and st2['path'].lower().endswith('.rgpj'), st2

    # 内容识别不靠后缀：把 .emprojects 字节改成 .rgpj 名字，仍识别为摸工坊工程
    fake = TMP / '伪装后缀.rgpj'
    fake.write_bytes(em_path.read_bytes())
    insp = ev("async(p)=>{const r=await MW.api.rgpjOpen(p,null,true);return {kind:r.kind,title:r.title,episodes:r.episodes};}", str(fake))
    assert insp['kind'] == 'emprojects' and insp['title'] and len(insp['episodes']) >= 1, insp
    print('PASS 打开工程文件：.emprojects / .rgpj 双向可开 + 内容识别 + 不再报 UTF-8 错误', flush=True)


def test_drop_emprojects_home(page, projects):
    """首页拖入 .emprojects：先提示识别结果与未保存警告；取消不改当前工程，确认后打开为本地工程。"""
    ev = page.evaluate
    fresh(page, rgl='[小白]:拖入摸工坊测试内容。', chars=CHARS)
    saved = ev("async()=>{const r=await MW.saveProject(true,'拖入摸工坊工程');return {name:r.name,path:r.path};}")
    em_path = actual_project_path(projects, saved)
    em_bytes = em_path.read_bytes()
    b64 = base64.b64encode(em_bytes).decode('ascii')

    # 制造未保存改动并回到首页
    ev("""async()=>{MW.S.doc.rgl='[小白]:旧工程未保存改动。';MW.S.ui.dirty=true;
      await MW.Home.show();}""")
    page.wait_for_function("()=>document.body.dataset.home==='1'", timeout=5000)

    drag = ev(DRAG_JS, {'name': '拖入摸工坊工程.emprojects', 'b64': b64})
    assert drag['display'] == 'flex' and drag['title'] == '松开打开工程', drag
    assert '.emprojects' in drag['sub'] and '.rgpj' in drag['sub'], drag
    ev(DROP_JS, {'name': '拖入摸工坊工程.emprojects', 'b64': b64})
    msg = wait_confirm(page)
    assert '识别到摸工坊工程' in msg and '拖入摸工坊工程' in msg, msg
    assert '未保存改动' in msg and '要现在打开吗' in msg, msg
    click_confirm(page, False)
    wait_drop_idle(page)
    after_cancel = ev("()=>({rgl:MW.S.doc.rgl,home:document.body.dataset.home||''})")
    assert '旧工程未保存改动' in after_cancel['rgl'] and after_cancel['home'] == '1', after_cancel

    # 再拖一次并确认：在首页直接打开
    ev(DROP_JS, {'name': '拖入摸工坊工程.emprojects', 'b64': b64})
    msg2 = wait_confirm(page)
    assert '识别到摸工坊工程' in msg2 and '要现在打开吗' in msg2, msg2
    click_confirm(page, True)
    page.wait_for_function("()=>MW.S.doc && MW.S.doc.rgl.includes('拖入摸工坊测试内容')", timeout=12000)
    wait_drop_idle(page)
    st = ev("""()=>({rgl:MW.S.doc.rgl,home:document.body.dataset.home||'',
      source:MW.S.source?MW.S.source.kind:null,
      bundle:MW.S.localBundle?{name:MW.S.localBundle.name,path:MW.S.localBundle.path}:null,
      recents:MW.Home.rows().map(r=>({kind:r.kind,title:r.title,name:r.name||''}))})""")
    assert st['home'] == '' and st['source'] is None and st['bundle'], st
    assert st['bundle']['path'].endswith('.emprojects'), st
    assert any(r['kind'] == 'local' and '拖入摸工坊工程' in (r['name'] or r['title']) for r in st['recents']), st['recents']
    assert ev("()=>MW.DropOpen.isProjectName('普通文件.txt')===false && MW.DropOpen.isProjectName('A.RGPJ')===true") is True
    print('PASS 拖拽打开 .emprojects：首页提示识别/未保存警告，取消不改稿，确认即打开并记入最近项目', flush=True)


def test_drop_rgpj(page, projects):
    """编辑器里拖入 .rgpj：自动识别为回声工坊工程，确认后导入成本地工程。"""
    ev = page.evaluate
    fresh(page, rgl='[小白]:回声拖入成功内容。', chars=CHARS)
    ev("async()=>{await MW.setMode('pro');}")
    rg = ev("async()=>{const r=await MW.api.exportDoc(MW.S.doc,'rgpj');return {content:r.content};}")
    b64 = base64.b64encode(rg['content'].encode('utf-8')).decode('ascii')
    name = '回声拖入测试.rgpj'

    drag = ev(DRAG_JS, {'name': name, 'b64': b64})
    assert drag['display'] == 'flex', drag
    ev(DROP_JS, {'name': name, 'b64': b64})
    msg = wait_confirm(page)
    assert '识别到回声工坊工程' in msg and '要现在打开吗' in msg, msg
    click_confirm(page, True)
    page.wait_for_function("()=>MW.S.doc && MW.S.doc.rgl.includes('回声拖入成功内容')", timeout=12000)
    wait_drop_idle(page)
    st = ev("""()=>({rgl:MW.S.doc.rgl,source:MW.S.source?MW.S.source.kind:null,
      bundle:MW.S.localBundle?{name:MW.S.localBundle.name,path:MW.S.localBundle.path,episodes:MW.S.localBundle.episodes}:null,
      episodes:MW.S.episodes||[]})""")
    assert st['source'] is None and st['bundle'] and len(st['episodes']) >= 1, st
    assert st['bundle']['path'].endswith('.emprojects'), st
    assert (Path(projects) / (st['bundle']['name'] + '.emprojects')).is_file(), st
    print('PASS 拖拽打开 .rgpj：自动识别回声工坊工程，确认后转换为本地工程打开', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round14-', dir=TMP) as projects:
        proc, url = start_server(projects)
        results = []
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1600, 'height': 900})
                page_errors = []
                page.on('pageerror', lambda e: page_errors.append(str(e)))
                page.set_default_timeout(15000)
                page.add_init_script("localStorage.setItem('mw.tourDone','1');localStorage.setItem('mw.autosave','off');")
                page.goto(url, wait_until='domcontentloaded')
                page.wait_for_function("()=>window.MW && MW.S && MW.S.ready && MW.Skin", timeout=30000)
                page.wait_for_selector('#coordsBtn', state='visible', timeout=30000)
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                idle(page)
                tests = [
                    ('test_open_dialog_accepts_both', lambda: test_open_dialog_accepts_both(page, projects)),
                    ('test_drop_emprojects_home', lambda: test_drop_emprojects_home(page, projects)),
                    ('test_drop_rgpj', lambda: test_drop_rgpj(page, projects)),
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
                            page.screenshot(path=str(REPORT / f'round14-{name}.png'))
                        except Exception:
                            pass
                        try:
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.Dialogs.close();}catch{}try{MW.pause();}catch{}try{await MW.setMode('pro');MW.Editor.setMode('script');}catch{}}")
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
        (REPORT / 'round14.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round14: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
