# -*- coding: utf-8 -*-
"""2026-12-22 第十五轮回归：
导出视频多选剧本批量导出（蒙版/Alpha/SRT 选项随每个剧本一起批量执行）、
每个剧本导出到独立子文件夹、导出名统一为「项目名-剧本名-YYYYMMDD-HHMMSS」。
出片接口用前端 mock 验证批量编排参数与结果路径，不依赖本机组 FFmpeg/Edge 离线渲染。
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
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tNA\tNA\tNA\t0\t0"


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


def setup_batch_project(page):
    page.evaluate("""async()=>{
      try{MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      d.meta.name='批量项目';
      d.rgl='[柳在宽]:第一集 的内容。';
      d.chars=`Name\\tSubtype\\tAnimation\\tBubble\\tVoice\\tSpeechRate\\tPitchRate\\n柳在宽\\tdefault\\tNA\\tNA\\tNA\\t0\\t0`;
      await MW.compileNow();
      MW.S.episodes=['第一集','第二集','第三集'];
      MW.S.localBundle={name:'批量工程',path:'X:/tmp/批量工程.emprojects',episode:'第一集',episodes:[...MW.S.episodes]};
      MW.S.source=null;
      window.__baseDoc=JSON.parse(JSON.stringify(d));
      window.__calls=[];
      MW.api.load=async(name,ep)=>{
        const copy=JSON.parse(JSON.stringify(window.__baseDoc));
        copy.meta.name='批量项目';
        copy.rgl='[柳在宽]:'+ep+' 的内容。';
        return {doc:copy,episode:ep,episodes:['第一集','第二集','第三集']};
      };
      MW.api.movieDoc=async(action,doc,opts)=>{
        if(action==='start'){
          const call={...opts, rgl:doc.rgl};
          window.__calls.push(call);
          const base=`${opts.projectName}-${opts.episodeName}-${opts.stamp}`;
          const root=opts.outDir||'D:/默认导出';
          const dir=`${root}/${base}`;
          const matte=opts.format==='matte';
          return {id:'job'+window.__calls.length,terminal:true,generated:true,phase:'完成',
            width:320,height:180,frames:10,logs:['[VideoBegin] '+opts.episodeName],warnings:[],
            path:matte?`${dir}/${base}-黑白蒙版.mp4`:`${dir}/${base}.mp4`,
            colorPath:matte?`${dir}/${base}.mp4`:'',
            alphaPath:opts.alphaexp?`${dir}/${base}.alpha.mp4`:'',
            subtitle:opts.srt?`${dir}/${base}.srt`:''};
        }
        return {id:data,terminal:true,generated:true,phase:'完成',width:320,height:180,frames:10,warnings:[],logs:[]};
      };
    }""")
    idle(page)


def test_multiselect_batch_export(page):
    ev = page.evaluate
    setup_batch_project(page)
    ev("()=>MW.Dialogs.openExport('video')")
    page.wait_for_selector('#movieEpList [data-movie-episode]', timeout=6000)
    info = ev("""()=>({
      opts:[...document.querySelectorAll('#movieEpList [data-movie-episode]')].map(x=>({v:x.value,checked:x.checked})),
      summary:document.querySelector('#movieEpSummary')?.textContent||'',
      note:document.querySelector('#movieEpNote')?.textContent||''})""")
    assert info['opts'] == [
        {'v': '第一集', 'checked': True},
        {'v': '第二集', 'checked': False},
        {'v': '第三集', 'checked': False},
    ], info
    assert '已选 1 / 3' in info['summary'], info
    assert '子文件夹' in info['note'] and '项目名-剧本名-时间' in info['note'], info

    ev("()=>document.querySelector('#movieEpAll').click()")
    page.wait_for_function("()=>document.querySelector('#movieEpSummary').textContent.includes('已选 3 / 3')")
    page.select_option('#movieFormat', 'matte')
    page.wait_for_selector('#moviePanel [data-movie-layer="bg"]')
    page.locator('#movieSrt').check()
    page.locator('#movieOutDir').fill('D:/批量导出')
    assert 'D:/批量导出' in page.locator('#movieOutNote').inner_text()
    page.locator('#expRun').click()
    page.wait_for_function("()=>window.__calls.length===3 && !document.querySelector('#expRun').disabled", timeout=15000)
    page.wait_for_function("()=>!document.querySelector('#copyMovie').hidden", timeout=5000)
    calls = ev("()=>window.__calls")
    assert [c['episodeName'] for c in calls] == ['第一集', '第二集', '第三集'], calls
    for i, c in enumerate(calls):
        assert c['projectName'] == '批量项目', c
        assert c['format'] == 'matte' and c['srt'] is True, c
        assert c['outDir'] == 'D:/批量导出', c
        assert c.get('layers') and c['layers'].get('bg') is False and c['layers'].get('ams') is True, c
        assert len(c['stamp']) == 15 and c['stamp'][8] == '-' and c['stamp'].replace('-', '').isdigit(), c
        assert ('第一集' if i == 0 else c['episodeName']) in c['rgl'], c
    logs = ev("()=>document.querySelector('#expLog').textContent")
    step = ev("()=>document.querySelector('#expStep').textContent")
    assert '3 个剧本' in step and '批量项目-第一集-' in logs and '批量项目-第二集-' in logs and '批量项目-第三集-' in logs, (step, logs)
    assert '黑白蒙版.mp4' in logs and '.srt' in logs, logs
    ev("()=>MW.closeModal()")
    page.wait_for_timeout(120)
    print('PASS 导出视频多选批量：3 个剧本顺序出片，蒙版/字幕选项随每个剧本生效，独立子文件夹与项目-剧本-时间命名', flush=True)


def test_multiselect_validation_and_single(page):
    ev = page.evaluate
    ev("()=>MW.Dialogs.openExport('video')")
    page.wait_for_selector('#movieEpList [data-movie-episode]', timeout=6000)
    ev("()=>document.querySelector('#movieEpNone').click()")
    page.wait_for_function("()=>document.querySelector('#movieEpSummary').textContent.includes('已选 0 / 3')")
    ev("()=>document.querySelector('#expRun').click()")
    page.wait_for_function("()=>document.querySelector('#expStep').textContent.includes('无法完成出片')", timeout=6000)
    assert ev("()=>window.__calls.length") == 3
    assert '至少勾选一个' in ev("()=>document.querySelector('#expLog').textContent")
    ev("()=>MW.closeModal()")
    page.wait_for_timeout(100)

    ev("()=>MW.Dialogs.openExport('video')")
    page.wait_for_selector('#movieEpList [data-movie-episode]', timeout=6000)
    assert ev("()=>document.querySelectorAll('#movieEpList [data-movie-episode]:checked').length") == 1
    ev("()=>document.querySelector('#expRun').click()")
    page.wait_for_function("()=>window.__calls.length===4 && !document.querySelector('#expRun').disabled", timeout=12000)
    last = ev("()=>window.__calls[3]")
    assert last['episodeName'] == '第一集' and last['format'] == 'mp4', last
    assert len(last['stamp']) == 15 and last['stamp'][8] == '-' and last['stamp'].replace('-', '').isdigit(), last
    step = ev("()=>document.querySelector('#expStep').textContent")
    logs = ev("()=>document.querySelector('#expLog').textContent")
    assert step.startswith('完成 · 320 × 180'), step
    assert f"批量项目-第一集-{last['stamp']}" in logs, logs
    ev("()=>MW.closeModal()")
    print('PASS 批量导出校验：未选剧本阻止出片；默认只导当前剧本并写项目-剧本-时间子文件夹名', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round15-', dir=TMP) as projects:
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
                    ('test_multiselect_batch_export', lambda: test_multiselect_batch_export(page)),
                    ('test_multiselect_validation_and_single', lambda: test_multiselect_validation_and_single(page)),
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
                            page.screenshot(path=str(REPORT / f'round15-{name}.png'))
                        except Exception:
                            pass
                        try:
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.closeModal();}catch{}try{MW.pause();}catch{}try{await MW.setMode('pro');}catch{}}")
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
        (REPORT / 'round15.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round15: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
