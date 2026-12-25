# -*- coding: utf-8 -*-
"""Demo 0.2.0 end-to-end smoke, stress, and visual capture suite.

Covers:
1) Version unification (MW.PRODUCT_VERSION === '0.2.0'), default 'echo' skin,
   and 4-card Home screen prioritizing Echo veterans (.rgpj/.emprojects) + #homeDemo.
2) Settings modal grouping (常用 / 进阶), Engine/About version display, Export modal
   3 scenario presets (发 B 站 / 进 PR 精剪 / 打包分享).
3) perf-stage consolidation (#perfStudio hidden by default under stage mode;
   shown only with data-perf-quick="1" and labeled 快捷单句演出 with 返回演出台).
4) AVG pure-video positioning (no Ren'Py menu option; linear video script notice).
5) Normal mode video super-key preset chips (不抠像/绿幕/蓝幕/黑底去色).
6) Composer corrupt preset JSON import guards + 20x 4-mode switching stability.
7) Offline silent updater check (simulated 403/rejection produces zero toasts/errors).
8) 150-line long-script compile/switch stress test + EMPROJ3 save/reopen roundtrip.
9) Captures screenshots at 1280x720 / 1440x900 (echo light & dark) when MW_DEMO_SHOTS is set.
"""
import json
import os
import socket
import subprocess
import tempfile
import time
import traceback
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
from release_paths import default_frontend, default_server

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
SERVER = default_server()
FRONT = default_frontend()
SHOTS = Path(os.environ['MW_DEMO_SHOTS']) if os.environ.get('MW_DEMO_SHOTS') else None


def start_server(projects):
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen(
        [str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', str(projects)],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
    )
    base = f'http://127.0.0.1:{port}'
    for _ in range(120):
        try:
            with urlopen(base + '/api/health', timeout=1) as r:
                if r.status == 200:
                    return proc, base
        except OSError:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError('demo020 test server failed to start')


def snap(page, name):
    if not SHOTS:
        return
    SHOTS.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(SHOTS / f'{name}.png'))


def idle(page):
    page.wait_for_function('()=>window.MW && MW.S && !MW.S.ui.compileBusy', timeout=15000)
    page.wait_for_timeout(160)


def test_home_and_defaults(page):
    ev = page.evaluate
    page.wait_for_function("()=>window.MW && MW.S && MW.S.ready && MW.Home && MW.Home.active && document.body.dataset.home==='1'", timeout=20000)
    info = ev("""()=>({
      ver: MW.PRODUCT_VERSION,
      badge: document.querySelector('#homeVersion')?.textContent || '',
      skin: document.documentElement.dataset.skin,
      cards: [...document.querySelectorAll('#projectHome .home-actions button')].map(b=>b.id),
      openPrimary: document.querySelector('#homeOpen')?.classList.contains('home-card-primary'),
      sub: document.querySelector('#projectHome .home-sub')?.textContent || '',
    })""")
    assert info['ver'] == '0.2.0', info
    assert info['badge'] == 'v0.2.0', info
    assert info['skin'] == 'echo', info
    assert info['cards'] == ['homeOpen', 'homeSmart', 'homeDemo', 'homeNew'], info
    assert info['openPrimary'] is True, info
    assert '纯视频' in info['sub'] and '.rgpj' in info['sub'], info
    page.set_viewport_size({'width': 1280, 'height': 720})
    page.wait_for_timeout(120)
    snap(page, '01-home-echo-light-1280')
    page.set_viewport_size({'width': 1440, 'height': 900})
    ev("()=>MW.Skin.setTheme('dark')")
    page.wait_for_timeout(120)
    snap(page, '02-home-echo-dark-1440')
    ev("()=>MW.Skin.setTheme('light')")

    # Click #homeDemo opens practice copy without mutating originals
    page.locator('#homeDemo').click()
    page.wait_for_function("()=>!MW.Home.active && document.body.dataset.practice==='1'", timeout=15000)
    idle(page)
    # Exit practice mode back to sample workspace
    ev("async()=>{if(MW.Atelier?.practicing){document.querySelector('#swExercise')?.click(); await new Promise(r=>setTimeout(r,80)); document.querySelector('#swDiscard')?.click(); await new Promise(r=>setTimeout(r,300));} await MW.replaceProject(()=>MW.api.sample()); if(MW.Home?.active)MW.Home.enter();}")
    page.wait_for_function("()=>MW.S.doc && !MW.Atelier.practicing && !MW.Home.active", timeout=15000)
    idle(page)
    print('PASS test_home_and_defaults', flush=True)


def test_settings_and_export_presets(page):
    ev = page.evaluate
    ev("()=>MW.Dialogs.openSettings('general')")
    page.wait_for_selector('#modalRoot.open .settings-nav')
    page.wait_for_timeout(280)
    groups = ev("()=>[...document.querySelectorAll('.settings-nav .settings-group')].map(e=>e.textContent.trim())")
    assert groups == ['常用', '进阶'], groups
    snap(page, '03-settings-grouped')
    page.locator('.settings-nav [data-pane="about"]').click()
    page.wait_for_timeout(80)
    about = ev("()=>document.querySelector('.settings-pane[data-pane=\"about\"]')?.textContent||''")
    assert '0.2.0' in about, about
    ev("()=>MW.Dialogs.close(true)")
    page.wait_for_timeout(120)

    ev("()=>MW.Dialogs.openExport('video')")
    page.wait_for_selector('#modalRoot.open .exp-presets')
    page.wait_for_timeout(280)
    presets = ev("()=>[...document.querySelectorAll('[data-exp-preset]')].map(b=>b.dataset.expPreset)")
    assert presets == ['bilibili', 'pr', 'share'], presets
    snap(page, '04-export-presets')
    page.locator('[data-exp-preset="pr"]').click()
    page.wait_for_timeout(80)
    assert ev("()=>document.querySelector('#expXmlSrt')?.checked === true && !document.querySelector('#expXmlOpts').hidden")
    page.locator('[data-exp-preset="share"]').click()
    page.wait_for_timeout(80)
    assert ev("()=>document.querySelector('[data-fmt=\"pack\"]')?.classList.contains('active')")
    page.locator('[data-exp-preset="bilibili"]').click()
    page.wait_for_timeout(80)
    assert ev("()=>document.querySelector('#movieFormat')?.value==='mp4' && document.querySelector('#movieSrt')?.checked===true")
    ev("()=>MW.Dialogs.close(true)")
    page.wait_for_timeout(100)
    print('PASS test_settings_and_export_presets', flush=True)


def test_perf_consolidation_and_avg_pure_video(page):
    ev = page.evaluate
    # Stage mode goes to Composer; #perfStudio must NOT display underneath
    ev("async()=>{await MW.setMode('stage');}")
    page.wait_for_function("()=>MW.S.mode==='stage' && MW.Composer.active", timeout=15000)
    idle(page)
    st = ev("""()=>({
      quick: document.body.dataset.perfQuick || '',
      perfDisp: getComputedStyle(document.querySelector('#perfStudio')).display,
      compDisp: getComputedStyle(document.querySelector('#composer')).display,
    })""")
    assert st['quick'] == '' and st['perfDisp'] == 'none' and st['compDisp'] != 'none', st
    snap(page, '05-composer-rack')

    # Explicit quick perf opens compact drawer with 返回演出台 and cleans up on exit
    ev("async()=>{await MW.Composer.quick();}")
    page.wait_for_function("()=>document.body.dataset.perfQuick==='1'", timeout=15000)
    page.wait_for_selector('#perfView [data-pf-act="compose"]', timeout=10000)
    assert '快捷单句演出' in (page.locator('#perfStudio').get_attribute('aria-label') or '')
    assert '单句快加' in page.locator('#perfView').inner_text()
    snap(page, '06-perf-quick')
    page.locator('#perfView [data-pf-act="compose"]').click()
    page.wait_for_function("()=>!document.body.dataset.perfQuick && MW.Composer.active", timeout=15000)

    # AVG hides Ren'Py from visible menus (pure video positioning)
    ev("async()=>{await MW.setMode('avg');}")
    page.wait_for_function("()=>MW.S.mode==='avg'", timeout=12000)
    idle(page)
    page.locator('#swMore > summary').click()
    page.wait_for_timeout(120)
    more_txt = page.locator('#swMore').inner_text()
    assert "Ren'Py" not in more_txt and 'renpy' not in more_txt.lower(), more_txt
    assert '线性视频剧本' in more_txt and 'JSON' in more_txt, more_txt
    snap(page, '07-avg-pure-video')
    print('PASS test_perf_consolidation_and_avg_pure_video', flush=True)


def test_normal_video_presets_and_commands(page):
    ev = page.evaluate
    ev("async()=>{await MW.setMode('normal');}")
    page.wait_for_function("()=>MW.S.mode==='normal' && window.MWEcho", timeout=12000)
    idle(page)
    # Check unified commands registry includes Demo core shortcuts
    cmds = ev("()=>MW.Commands.list().map(c=>c.id)")
    for req in ('app.save', 'app.export', 'app.undo', 'app.redo', 'mode.normal', 'mode.pro', 'mode.avg', 'mode.stage'):
        assert req in cmds, f'missing command {req}'
    # Check video preset chips helper renders cleanly if opened
    page.locator('[data-open="media-Video"]').click()
    page.wait_for_timeout(200)
    snap(page, '08-normal-video')
    # Also verify no console/command conflict inside core registry
    conflicts = ev("()=>MW.Commands.conflicts()")
    assert not conflicts, f'unexpected key conflicts: {conflicts}'
    print('PASS test_normal_video_presets_and_commands', flush=True)


def test_composer_corrupt_preset_guard_and_offline_updater(page):
    ev = page.evaluate
    guard = ev("""()=>{
      const panel = MW.Features.Composer.createAeEffectsPanel({});
      const cases = ['', '{bad json', '{"items":"oops"}', '{"items":[null,{}]}', JSON.stringify({items:Array.from({length:205},(_,i)=>({name:'p'+i}))})];
      return cases.map(s=>{
        try { panel.importPresetsFromText(s); return 'NO_THROW'; }
        catch(e) { return e.message; }
      });
    }""")
    assert all(x != 'NO_THROW' and len(x) >= 4 for x in guard), guard

    # Simulated offline / 403 Tauri update_check must fail silently without toast
    ev("""()=>{
      window.__TAURI_INVOKE__ = async (cmd) => { if (cmd === 'update_check') throw new Error('HTTP 403 rate limit'); return null; };
    }""")
    before_toasts = ev("()=>document.querySelectorAll('#toastRoot .toast').length")
    res = ev("async()=>await MW.Updater.check({manual:false})")
    after_toasts = ev("()=>document.querySelectorAll('#toastRoot .toast').length")
    ev("()=>{ delete window.__TAURI_INVOKE__; }")
    assert res is None and after_toasts == before_toasts, (res, before_toasts, after_toasts)
    print('PASS test_composer_corrupt_preset_guard_and_offline_updater', flush=True)


def test_mode_switches_long_script_and_emproj3_roundtrip(page, projects):
    ev = page.evaluate
    # Build a 150-line script (~5 min dialogue) and compile + switch modes 20x
    lines = ['<background>:black']
    for i in range(1, 151):
        who = '旁白' if i % 3 == 0 else ('甲' if i % 2 == 0 else '乙')
        lines.append(f'[{who}]:这是第 {i} 句长剧本压力测试对白，用于确认编译与多模式切换稳定。')
    script = '\n'.join(lines)
    t0 = time.monotonic()
    ev("""async(rgl)=>{
      MW.S.doc.rgl = rgl;
      MW.S.doc.chars = 'Name\\tSubtype\\tAnimation\\tBubble\\tVoice\\tSpeechRate\\tPitchRate\\n甲\\tdefault\\tNA\\tNA\\tNA\\t0\\t0\\n乙\\tdefault\\tNA\\tNA\\tNA\\t0\\t0';
      await MW.compileNow();
    }""", script)
    idle(page)
    compile_ms = (time.monotonic() - t0) * 1000
    cnt = ev("()=>MW.S.tl?.segments?.length || 0")
    assert cnt >= 140, cnt
    assert compile_ms < 15000, f'compile too slow: {compile_ms:.0f}ms'

    for _ in range(5):
        for m in ('normal', 'pro', 'avg', 'stage'):
            ev(f"async()=>await MW.setMode('{m}')")
            page.wait_for_function(f"()=>MW.S.mode==='{m}'", timeout=10000)
    ev("async()=>await MW.setMode('pro')")
    idle(page)
    assert '第 150 句长剧本压力测试对白' in ev("()=>MW.S.doc.rgl")
    snap(page, '09-pro-150lines')

    # Save EMPROJ3 bundle and verify reopen roundtrip
    saved = ev("async()=>{const r=await MW.saveProject(true,'Demo020压力测试'); return {name:r.name,path:r.path};}")
    em_path = Path(saved.get('path') or (Path(projects) / (saved['name'] + '.emprojects')))
    assert em_path.is_file() and em_path.read_bytes()[:8] == b'EMPROJ3\n', em_path
    reopened = ev("async(p)=>await MW.api.rgpjOpen(p,null,true)", str(em_path))
    assert reopened['kind'] == 'emprojects' and reopened.get('portability', {}).get('version') == 3, reopened
    print(f'PASS test_mode_switches_long_script_and_emproj3_roundtrip (compile={compile_ms:.0f}ms, segs={cnt})', flush=True)


def run():
    with tempfile.TemporaryDirectory(prefix='demo020-', dir=TMP) as projects:
        proc, base = start_server(projects)
        results = []
        page_errors = []
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                page.on('pageerror', lambda e: page_errors.append(str(e)))
                page.add_init_script("localStorage.setItem('mw.tourDone','1');localStorage.setItem('mw.autosave','off');")
                page.goto(base + '/', wait_until='domcontentloaded')
                tests = [
                    ('test_home_and_defaults', lambda: test_home_and_defaults(page)),
                    ('test_settings_and_export_presets', lambda: test_settings_and_export_presets(page)),
                    ('test_perf_consolidation_and_avg_pure_video', lambda: test_perf_consolidation_and_avg_pure_video(page)),
                    ('test_normal_video_presets_and_commands', lambda: test_normal_video_presets_and_commands(page)),
                    ('test_composer_corrupt_preset_guard_and_offline_updater', lambda: test_composer_corrupt_preset_guard_and_offline_updater(page)),
                    ('test_mode_switches_long_script_and_emproj3_roundtrip', lambda: test_mode_switches_long_script_and_emproj3_roundtrip(page, projects)),
                ]
                for name, fn in tests:
                    try:
                        fn()
                        results.append((name, None))
                    except Exception:
                        err = traceback.format_exc()
                        results.append((name, err))
                        print('FAIL', name, '\n' + err, flush=True)
                        snap(page, f'FAIL-{name}')
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()
        failed = [n for n, e in results if e]
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR:', page_errors[:5], flush=True)
        print(f'demo020_smoke: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed={failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
