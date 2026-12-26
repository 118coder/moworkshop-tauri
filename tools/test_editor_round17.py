# -*- coding: utf-8 -*-
"""2026-12-22 第十七轮回归：
1) 定时 Tab 补全改用规范参数 duration，不再生成旧 hold= 导致 E_AT；
2) 运行日志窗口「复制日志」按钮可把前端+服务端日志写入剪贴板。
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


def fresh(page):
    page.evaluate("""async()=>{
      try{MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      d.meta.name='定时与复制日志测试';
      d.rgl='[小白]:第一句测试。\\n[小白]:第二句测试。';
      d.chars=`Name\\tSubtype\\tAnimation\\tBubble\\tVoice\\tSpeechRate\\tPitchRate\\n小白\\tdefault\\tNA\\tNA\\tNA\\t0\\t0`;
      d.overrides.lines={};
      await MW.compileNow();
      MW.pause(); MW.seekFrame(0);
    }""")
    idle(page)


def test_at_duration_tab_and_compile(page):
    """定时 Tab 补全写 duration，显示/回译往返一致，编译不再报 hold E_AT。"""
    ev = page.evaluate
    fresh(page)
    info = ev("""()=>{
      const z=MW.CommandZh;
      return {
        durShow:z.show('<at>:duration=59'),
        durRead:z.read('<定时>:时长=59'),
        timeShow:z.show('<at>:time=(0,30),track=1'),
        timeRead:z.read('<定时>:时间=(0,30),轨道=1')
      };
    }""")
    assert info['durShow'] == '<定时>:时长=59', info
    assert info['durRead'] == '<at>:duration=59', info
    assert info['timeShow'] == '<定时>:时间=(0,30),轨道=1', info
    assert info['timeRead'] == '<at>:time=(0,30),track=1', info

    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript()}")
    page.wait_for_selector('#rglInput:not([readonly])')
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')

    def choose(text, exact=False):
        page.wait_for_selector('#rglPopup:not([hidden])')
        buttons = page.locator('#rglPopup button')
        if exact:
            btn = buttons.filter(has_text=re.compile(r'^\s*' + re.escape(text) + r'\s*$')).first
        else:
            btn = buttons.filter(has_text=text).first
        assert btn.count(), (text, page.locator('#rglPopup').inner_text())
        btn.click(); page.wait_for_timeout(90)

    page.keyboard.press('Tab'); choose('定时', exact=True)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    menu = page.locator('#rglPopup').inner_text()
    assert '时长=' in menu and '时间=(0,30)' in menu, menu
    choose('时长=', exact=True)
    page.keyboard.press('Tab'); choose('30', exact=True)
    page.keyboard.press('Escape')
    last = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last == '<定时>:时长=30', last
    assert ev("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<at>:duration=30'
    assert 'hold=' not in last, last

    # 时间元组分支仍正常，选完时间后只再给轨道，不再塞重复的时长
    ev("()=>{const t=document.querySelector('#rglInput');t.focus();t.setSelectionRange(t.value.length,t.value.length)}")
    page.keyboard.press('Enter')
    page.keyboard.press('Tab'); choose('定时', exact=True)
    page.keyboard.press('Tab'); choose('默认 时间=(0,30)')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    extra = page.locator('#rglPopup').inner_text()
    assert '轨道=' in extra and '时长=' not in extra, extra
    choose('轨道=', exact=True)
    page.keyboard.press('Tab'); choose('1', exact=True)
    page.keyboard.press('Escape')
    last2 = ev("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last2 == '<定时>:时间=(0,30),轨道=1', last2
    assert ev("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<at>:time=(0,30),track=1'

    # 规范修复语法在真实内核编译中零错误零提醒（含运行日志里那三行旧写法对应的新写法）
    diags = ev("""async()=>{
      const d=MW.S.doc;
      d.rgl='<fx:fx.flash>:time=(0,24),amount=(0.9,0.9),color=#fff8ea\\n<fx:fx.shake>:time=(0,30),strength=(20,20)\\n<at>:duration=59\\n[小白]:第一句。';
      await MW.compileNow();
      const g=MW.S.diags||{};
      return {errors:(g.errors||[]).map(e=>e.code+':'+e.message),warnings:(g.warnings||[]).map(e=>e.code+':'+e.message)};
    }""")
    assert diags['errors'] == [] and diags['warnings'] == [], diags
    print('PASS 定时 Tab 写 duration（不再生成 hold=），显示/回译与真实编译零错误', flush=True)


def test_runtime_log_copy_button(page):
    """运行日志窗口有「复制日志」按钮，点击后复制前端+服务端日志内容。"""
    ev = page.evaluate
    fresh(page)
    ev("async()=>{MW.Log.info('test','复制日志按钮标记'); await MW.Log.flush();}")
    page.wait_for_function("""async()=>{
      try{const r=await MW.api.logRead(500);return !!(r&&r.ok&&r.text&&r.text.includes('复制日志按钮标记'));}catch(e){return false;}
    }""", timeout=8000)
    ev("""()=>{
      window.__copied='';
      try{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(t)=>{window.__copied=String(t);}}});}catch(e){}
      MW.Dialogs.openConsole();
    }""")
    page.wait_for_selector('#logCopy', timeout=6000)
    label = ev("()=>document.querySelector('#logCopy').textContent.trim()")
    assert label == '复制日志', label
    ev("()=>document.querySelector('#logCopy').click()")
    page.wait_for_function("()=>window.__copied && window.__copied.includes('复制日志按钮标记')", timeout=10000)
    copied = ev("()=>window.__copied")
    assert '===== 本地服务日志 =====' in copied, copied[:500]
    assert '服务启动' in copied, copied[-1000:]
    hint = ev("()=>document.querySelector('#logHint')?.textContent||''")
    assert '已复制' in hint, hint
    ev("()=>{try{MW.closeModal();}catch{}}")
    print('PASS 运行日志窗口「复制日志」按钮：前端+服务端日志可一键复制', flush=True)


def test_stage_command_placeholders(page):
    """演出台插入「黑场换景」组合指令时，把「背景名」换成真实背景，不再产生 W_MEDIA_404。"""
    ev = page.evaluate
    fresh(page)
    ev("""async()=>{
      const d=MW.S.doc;
      d.rgl='<background>:bg_street\\n[小白]:第一句台词。\\n[小白]:第二句台词。';
      await MW.compileNow();
      MW.pause(); MW.selectLine(2,{seek:false});
      await MW.setMode('stage');
    }""")
    page.wait_for_function("()=>MW.Composer.active", timeout=10000)
    ev("async()=>{await MW.Composer.quick();}")
    page.wait_for_function("()=>MW.Perf.catalog && document.querySelector('#perfLib [data-pf-group=cmd]')", timeout=15000)
    page.locator('#perfLib [data-pf-group=cmd]').click()
    page.wait_for_selector('#perfLib [data-pf-pick="cmd:cmd.cut"]', timeout=8000)
    page.locator('#perfLib [data-pf-pick="cmd:cmd.cut"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('<fx:curtain.close>'))", timeout=10000)
    idle(page)
    ls = ev("()=>MW.lines()")
    assert not any('背景名' in l for l in ls), ls
    assert any(l == '<background>:bg_street' for l in ls), ls
    diags = ev("()=>{const g=MW.S.diags||{};return {e:(g.errors||[]).map(x=>x.code+':'+x.message),w:(g.warnings||[]).map(x=>x.code+':'+x.message)}}")
    assert diags['e'] == [] and diags['w'] == [], diags
    ev("async()=>{try{MW.Perf.exit();}catch{} await MW.setMode('pro');}")
    print('PASS 演出台组合指令占位替换：黑场换景自动填入真实背景，无 W_MEDIA_404', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round17-', dir=TMP) as projects:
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
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                idle(page)
                tests = [
                    ('test_at_duration_tab_and_compile', lambda: test_at_duration_tab_and_compile(page)),
                    ('test_runtime_log_copy_button', lambda: test_runtime_log_copy_button(page)),
                    ('test_stage_command_placeholders', lambda: test_stage_command_placeholders(page)),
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
                            page.keyboard.press('Escape')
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
        (REPORT / 'round17.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round17: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
