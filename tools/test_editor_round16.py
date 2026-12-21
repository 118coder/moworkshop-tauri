# -*- coding: utf-8 -*-
"""2026-12-22 第十六轮回归：
1) 预览播放卡住修复：主循环异常被保护并记录运行日志，连续失败自动暂停；恢复后可重新播放；
2) 运行日志：前端操作/播放/异常自动写入服务端日志，对话窗实时展示前后端日志；
3) 导出日志：诊断日志保存到 projects/.moworkshop/logs 并下载，含前端与服务端日志。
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


def fresh(page):
    page.evaluate("""async()=>{
      try{MW.Dialogs.close();}catch{}
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      d.meta.name='日志与播放测试';
      d.rgl='[柳在宽]:第一句播放测试，用来确认播放时间会继续推进。\\n[柳在宽]:第二句播放测试，继续推进。\\n[柳在宽]:第三句播放测试，仍然推进。';
      d.chars=`Name\\tSubtype\\tAnimation\\tBubble\\tVoice\\tSpeechRate\\tPitchRate\\n柳在宽\\tdefault\\tNA\\tNA\\tNA\\t0\\t0`;
      d.overrides.lines={};
      await MW.compileNow();
      MW.pause(); MW.seekFrame(0); MW.S.speed=1;
    }""")
    idle(page)


def test_playback_survives_errors(page):
    """绘制抛异常不能把 rAF 主循环打断；连续异常自动暂停，恢复后能继续播放。"""
    ev = page.evaluate
    fresh(page)
    ev("""async()=>{
      window.__origStageDraw=MW.Stage.draw;
      window.__drawThrown=0;
      MW.Stage.draw=function(...args){
        if(window.__drawThrown<2){window.__drawThrown++;throw new Error('测试绘制异常');}
        return window.__origStageDraw.apply(this,args);
      };
      MW.seekFrame(0); MW.play();
    }""")
    page.wait_for_function("()=>window.__drawThrown>=2 && MW.S.playing && MW.S.time>1", timeout=6000)
    stopped = ev("()=>{MW.pause();return {playing:MW.S.playing,time:MW.S.time};}")
    assert stopped['playing'] is False, stopped
    logs = ev("()=>({local:MW.Log.entries().filter(e=>e.cat==='play').map(e=>e.msg), all:MW.Log.entries().length})")
    assert any('预览主循环异常' in m for m in logs['local']), logs
    # 持续异常：连续 3 次自动暂停，不永久冻结；恢复绘制后还能正常播放。
    ev("""()=>{
      window.__persistErr=0;
      MW.Stage.draw=function(){window.__persistErr++;throw new Error('持续绘制异常');};
      MW.seekFrame(0); MW.play();
    }""")
    page.wait_for_function("()=>MW.S.playing===false && MW.Log.entries().some(e=>e.msg.includes('连续 3 次播放异常'))", timeout=8000)
    ev("""()=>{
      MW.Stage.draw=window.__origStageDraw; delete window.__origStageDraw;
      MW.Stage.invalidate?.(); MW.seekFrame(0); MW.play();
    }""")
    page.wait_for_function("()=>MW.S.playing && MW.S.time>1", timeout=6000)
    ev("()=>MW.pause()")
    print('PASS 预览播放保护：绘制异常不打断主循环，连续 3 次异常自动暂停，恢复后继续播放', flush=True)


def test_runtime_logs_and_export(page, projects):
    """运行日志落盘、运行日志弹窗可读、导出日志保存并下载完整前后端日志。"""
    ev = page.evaluate
    fresh(page)
    ev("""()=>{
      MW.Log.info('test','运行日志标记-播放测试');
      console.error('控制台错误标记', {code:42});
      window.dispatchEvent(new ErrorEvent('error',{message:'页面异常标记',error:new Error('页面异常标记')}));
    }""")
    page.wait_for_function("()=>MW.Log.entries().some(e=>(e.msg+' '+e.detail).includes('页面异常标记'))", timeout=5000)
    ev("async()=>{MW.Log.info('test','手动错误标记'); await MW.Log.flush();}")
    # 等后台日志写入服务端文件
    page.wait_for_function("""async()=>{
      if(!MW.api||!MW.api.logRead)return false;
      try{const r=await MW.api.logRead(500);return !!(r&&r.ok&&r.text&&r.text.includes('手动错误标记'));}catch(e){return false;}
    }""", timeout=8000)
    srv = ev("async()=>{const r=await MW.api.logRead(800);return {ok:r.ok,file:r.file,text:r.text};}")
    assert srv['ok'] and Path(srv['file']).is_file(), srv
    for marker in ('手动错误标记', '控制台错误标记', '页面异常标记', 'ui:test', 'ui:play'):
        assert marker in srv['text'], (marker, srv['text'][-1500:])
    # 运行日志弹窗：展示前后端日志，导出日志按钮保存并下载诊断文件
    ev("""()=>{
      window.__dl=[];
      window.__origDownload=MW.Dialogs.download;
      MW.Dialogs.download=(filename,content,mime)=>{window.__dl.push({filename,content,mime});};
      MW.Dialogs.openConsole();
    }""")
    page.wait_for_selector('#logExport', timeout=6000)
    page.wait_for_function("()=>{const p=document.querySelector('#taskOutput');return p&&p.textContent.includes('手动错误标记');}", timeout=8000)
    ev("()=>document.querySelector('#logExport').click()")
    page.wait_for_function("()=>window.__dl.length>0 && (document.querySelector('#logHint')?.textContent||'').includes('已保存')", timeout=10000)
    hint = ev("()=>document.querySelector('#logHint').textContent")
    assert '已保存：' in hint, hint
    log_path = Path(hint.split('已保存：', 1)[1].strip())
    assert log_path.is_file(), log_path
    content = log_path.read_text(encoding='utf-8')
    dl = ev("()=>window.__dl[0]")
    assert dl['filename'].startswith('诊断日志-') and dl['filename'].endswith('.log'), dl['filename']
    for needle in ('===== 前端运行日志 =====', '===== 本地服务日志 =====', '手动错误标记', '页面异常标记', '本地服务日志'):
        assert needle in content and needle in dl['content'], needle
    assert any('出片' in line or '启动' in line or 'api' in line for line in srv['text'].splitlines()), srv['text'][-800:]
    ev("()=>{ try{MW.closeModal();}catch{} if(window.__origDownload)MW.Dialogs.download=window.__origDownload; }")
    print('PASS 运行日志与导出日志：前端事件/异常落盘，弹窗可查看，诊断日志保存并下载', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round16-', dir=TMP) as projects:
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
                    ('test_playback_survives_errors', lambda: test_playback_survives_errors(page)),
                    ('test_runtime_logs_and_export', lambda: test_runtime_logs_and_export(page, projects)),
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
                            page.evaluate("()=>{try{if(window.__origStageDraw){MW.Stage.draw=window.__origStageDraw;delete window.__origStageDraw;}window.__stageBroken=false;}catch(e){}}")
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
        (REPORT / 'round16.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round16: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
