# -*- coding: utf-8 -*-
"""2026-12-21 第十一轮回归：
1) 媒体音量设置持久化并用于试听/舞台/出片；
2) 资源改名同步剧本引用（含节奏音指令）+ 替换前校验 + 校验失败不改动并明确提示；
3) 切换剧本期数前自动写回当前集，来回切换保留编辑内容，不误弹“未保存”。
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
    page.wait_for_timeout(220)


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


def test_media_volume_persist_and_playback(page):
    """属性面板改音量并确认后：写回媒体定义、保存到工程文件，试听/舞台 BGM/音效都按该音量响度。"""
    ev = page.evaluate
    media = "\n".join([
        "雨声 = Audio(filepath='@/audio/rain.wav',volume=40)",
        "曲 = BGM(filepath='@/audio/bgm.wav',volume=25)",
    ])
    rgl = "<BGM>:曲\n[小白]:听听雨声。{雨声}"
    fresh(page, rgl=rgl, media=media, chars=CHARS)
    ev("""()=>{
      if(!window.__origAudio){
        window.__origAudio=window.Audio; window.__auds=[];
        window.Audio=function(src){
          const a=new window.__origAudio(src); a.__src=String(src||''); window.__auds.push(a); return a;
        };
        window.Audio.prototype=window.__origAudio.prototype;
      }
      window.__auds.length=0;
      MW.S.sound=true; MW.S.volume=0.5;
    }""")
    try:
        ev("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({id:'media-Audio',kind:'media',type:'Audio'});}")
        page.wait_for_selector('#echoNormal .en-card')
        page.locator('#echoNormal .en-card').filter(has_text='雨声').first.click()
        page.wait_for_selector('#enProps [data-val-act="num:volume"]')
        page.locator('#enProps [data-val-act="num:volume"]').click()
        inp = page.locator('#enProps .val-inline-input')
        inp.fill('80')
        inp.press('Enter')
        page.wait_for_function("()=>/雨声 = Audio\\([^\\n]*volume=80/.test(MW.S.doc.media)", timeout=8000)
        idle(page)
        assert abs(ev("()=>MW.mediaVolumeGain('雨声')") - 0.8) < 1e-9
        assert abs(ev("()=>MW.mediaVolumeGain('曲')") - 0.25) < 1e-9
        # 媒体卡片双击试听：用媒体定义音量
        ev("()=>{window.__auds.length=0;}")
        page.locator('#echoNormal .en-card').filter(has_text='雨声').first.dblclick()
        page.wait_for_function("()=>window.__auds.length>0", timeout=6000)
        played = ev("()=>{const a=window.__auds.at(-1);return {src:a.__src,vol:Number(a.volume)};}")
        assert abs(played['vol'] - 0.4) < 1e-6, played  # 0.5 * 0.8
        # 舞台：BGM 用 BGM 媒体音量，音效用 Audio 媒体音量
        ev("""()=>{
          window.__auds.length=0;
          const S=MW.S; S.sound=true; S.volume=0.5; S.playing=true; S.time=0;
          MW.Sound.stopBgm(); MW.Sound.restart();
          const seg0=MW.S.tl.segments.find(s=>s.scene&&s.scene.music==='曲')||MW.segAt(0);
          S.time=seg0.start; MW.Sound.onSegment(seg0);
        }""")
        # BGM 与音效元素已接入 master（master.gain 已乘 MW.S.volume * 0.55），元素自身不再重复乘 MW.S.volume。
        bgm = ev("""()=>{const a=window.__auds.find(x=>/bgm\\.wav/i.test(x.__src));return a?Number(a.volume):null;}""")
        assert bgm is not None and abs(bgm - (0.9 * 0.25)) < 0.02, bgm
        sfx = ev("""()=>{const a=window.__auds.find(x=>/rain\\.wav/i.test(x.__src));return a?Number(a.volume):null;}""")
        assert sfx is not None and abs(sfx - 0.8) < 0.02, sfx
        ev("()=>{MW.S.playing=false;MW.Sound.restart();}")
        # 保存并重新载入工程：音量修改持久保存在工程文件里
        saved = ev("async()=>{const r=await MW.saveProject(true);return {name:r.name,media:MW.S.doc.media};}")
        assert 'volume=80' in saved['media'], saved
        reloaded = ev("""async(name)=>{await MW.replaceProject(()=>MW.api.load(name));
          return {media:MW.S.doc.media,gain:MW.mediaVolumeGain('雨声')};}""", saved['name'])
        assert 'volume=80' in reloaded['media'] and abs(reloaded['gain'] - 0.8) < 1e-9, reloaded
        print('PASS 媒体音量持久化：属性确认写回 + 试听/舞台 BGM/音效按媒体音量 + 重开工程保留', flush=True)
    finally:
        ev("""()=>{try{MW.S.playing=false;MW.Sound.stopBgm();MW.Sound.restart();}catch{}
          if(window.__origAudio){window.Audio=window.__origAudio;delete window.__origAudio;}
          delete window.__auds;}""")


def test_media_rename_sync_and_validation(page):
    """改名同步剧本引用（音效框 + 全局/预设/角色头节奏音），不误改同名普通文字和其他资源；校验失败不改动并提示。"""
    ev = page.evaluate
    media = "\n".join([
        "下雨音效 = Audio(filepath='@/audio/rain.wav',volume=100)",
        "下雨音效2 = Audio(filepath='@/audio/rain2.wav',volume=100)",
        "雨伞 = Background(filepath='@/bg/umbrella.png',scale=1)",
    ])
    rgl = "\n".join([
        "[小白]:窗外下雨音效真好听，下雨音效2也不错。{下雨音效;5}",
        "<全局:节奏音=下雨音效 每几轮播放一次节奏音=2 从第几句开始=1 模式=叠加>",
        "[小白]<节奏音=下雨音效>:再来{下雨音效;*0.5}",
        "[小白]:还有{下雨音效2}",
    ])
    fresh(page, rgl=rgl, media=media, chars=CHARS)
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();}")
    page.wait_for_timeout(200)
    ev("""()=>{
      window.__toasts=[];
      if(!window.__origToast){window.__origToast=MW.toast;MW.toast=(m,k,ms)=>{window.__toasts.push({m,k});return window.__origToast(m,k,ms);};}
      window.__origConfirm=MW.native.confirm; MW.native.confirm=async()=>true;
    }""")
    try:
        res = ev("""async()=>{window.__toasts=[];await MWEcho.debug.rename('下雨音效','下雨2音效');
          return {media:MW.S.doc.media,rgl:MW.S.doc.rgl,toasts:window.__toasts.slice()};}""")
        assert '下雨2音效 = Audio' in res['media'] and '下雨音效2 = Audio' in res['media'], res['media']
        out = res['rgl']
        assert '窗外下雨音效真好听，下雨音效2也不错' in out, out
        assert '{下雨2音效;5}' in out and '{下雨2音效;*0.5}' in out and '{下雨音效2}' in out, out
        assert '节奏音=下雨2音效 每几轮' in out, out
        assert '[小白]<节奏音=下雨2音效>:' in out, out
        assert '节奏音=下雨音效 ' not in out, out
        # 校验失败一：新名与现有资源冲突 → 不改动并明确提示
        before = ev("()=>({media:MW.S.doc.media,rgl:MW.S.doc.rgl,chars:MW.S.doc.chars})")
        res2 = ev("""async()=>{window.__toasts=[];await MWEcho.debug.rename('下雨2音效','下雨音效2');
          return {media:MW.S.doc.media,rgl:MW.S.doc.rgl,chars:MW.S.doc.chars,toasts:window.__toasts.slice()};}""")
        assert res2['media'] == before['media'] and res2['rgl'] == before['rgl'] and res2['chars'] == before['chars']
        assert any(('未做任何修改' in t['m']) for t in res2['toasts']), res2['toasts']
        # 校验失败二：名字含非法字符 → 不改动并明确提示
        res3 = ev("""async()=>{window.__toasts=[];await MWEcho.debug.rename('下雨2音效','坏=名');
          return {media:MW.S.doc.media,rgl:MW.S.doc.rgl,toasts:window.__toasts.slice()};}""")
        assert res3['media'] == before['media'] and res3['rgl'] == before['rgl']
        assert any(('未做任何修改' in t['m']) for t in res3['toasts']), res3['toasts']
        # 服务端校验：剧本含无法解析且提到旧名的行 → 拒绝且原文档不变
        api = ev("""async()=>{const doc=structuredClone(MW.S.doc);doc.rgl='这一行解析不了 {下雨2音效}';
          try{const r=await MW.api.rename(doc,'media','下雨2音效','新雨声',{mediaType:'Audio'});return {ok:true,r};}
          catch(e){return {ok:false,msg:String(e&&e.message||e)};}}""")
        assert not api['ok'] and '未做任何修改' in api['msg'], api
        # 素材路径精确替换：同名子串 / 另一个路径不能误改
        rep = ev("""()=>{const t="甲 = Audio(filepath='@/a/rain.wav',volume=100)\\n乙 = Audio(filepath='@/a/rain.wav2',volume=100)";
          return MW.Features.Library.replaceMediaPathExact(t,'@/a/rain.wav','@/a/rain2.wav');}""")
        assert rep['changed'] == 1 and "@/a/rain2.wav'" in rep['text'] and "@/a/rain.wav2'" in rep['text'], rep
        print('PASS 资源改名：同步音效框与节奏音指令 + 不误改同名文字/其他资源 + 校验失败不改动并提示', flush=True)
    finally:
        ev("""()=>{if(window.__origConfirm)MW.native.confirm=window.__origConfirm;
          if(window.__origToast){MW.toast=window.__origToast;delete window.__origToast;}delete window.__toasts;}""")


def test_episode_switch_preserves_edits_no_false_prompt(page, projects):
    """第二期编辑后切第一期：先写回 .emprojects 再切，不弹“未保存”，来回切换编辑内容仍在。"""
    ev = page.evaluate
    fresh(page)
    title = '第十一轮多集'
    merged = ev("""async(title)=>{
      const base=MW.S.doc, out={};
      for(const ep of ['第一期','第二期','第三期']){
        const d=structuredClone(base);
        d.meta={...d.meta,name:title};
        d.rgl='[小白]:'+ep+'的初始内容。';
        const res=await fetch('/api/export',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({doc:d,format:'rgpj',episode:ep})});
        const j=await res.json(); if(!j.ok) throw Error(j.error?.message||'export failed');
        out[ep]=JSON.parse(j.content);
      }
      const all=out['第一期'];
      all.config={...all.config,Name:title};
      all.logfile={'第一期':out['第一期'].logfile['第一期'],'第二期':out['第二期'].logfile['第二期'],'第三期':out['第三期'].logfile['第三期']};
      return JSON.stringify(all);
    }""", title)
    path = TMP / 'round11-episodes.rgpj'
    path.write_text(merged, encoding='utf-8')
    try:
        ev("""async(path)=>{await MW.replaceProject(()=>MW.api.rgpjOpen(path,'第一期'),{source:true});}""", str(path))
        ev("async(t)=>{await MW.saveProject(true,t);}", title)
        ev("async(t)=>{await MW.loadProject(t);}", title)
        ev("""()=>{
          window.__confs=[];window.__toasts=[];
          if(!window.__origToast){window.__origToast=MW.toast;MW.toast=(m,k,ms)=>{window.__toasts.push({m,k});return window.__origToast(m,k,ms);};}
          window.__origConfirm=MW.native.confirm;MW.native.confirm=async(m,t)=>{window.__confs.push({m,t});return true;};
        }""")
        res = ev("""async()=>{
          await MWEcho.openEpisode('第二期'); await new Promise(r=>setTimeout(r,240));
          MW.mark('编辑第二期'); MW.S.doc.rgl='[小白]:第二期的新编辑内容。'; MW.S.ui.dirty=true; await MW.compileNow();
          const dirtyBefore=MW.S.ui.dirty;
          await MWEcho.openEpisode('第一期'); await new Promise(r=>setTimeout(r,280));
          const atFirst={ep:MW.currentEpisode(),rgl:MW.S.doc.rgl,dirty:MW.S.ui.dirty,confs:window.__confs.slice()};
          await MWEcho.openEpisode('第二期'); await new Promise(r=>setTimeout(r,280));
          const back={ep:MW.currentEpisode(),rgl:MW.S.doc.rgl,dirty:MW.S.ui.dirty,confs:window.__confs.slice()};
          return {dirtyBefore,atFirst,back};
        }""")
        assert res['dirtyBefore'] is True, res
        assert res['atFirst']['ep'] == '第一期' and '第一期的初始内容' in res['atFirst']['rgl'], res
        assert res['atFirst']['dirty'] is False and res['atFirst']['confs'] == [], res
        assert res['back']['ep'] == '第二期' and '第二期的新编辑内容' in res['back']['rgl'], res
        assert res['back']['confs'] == [], res
        # 只有脏标记、内容其实没变（如撤销回原样）：也不应误弹未保存
        res2 = ev("""async()=>{MW.S.ui.dirty=true;await MWEcho.openEpisode('第一期');await new Promise(r=>setTimeout(r,240));
          return {dirty:MW.S.ui.dirty,confs:window.__confs.slice()};}""")
        assert res2['confs'] == [] and res2['dirty'] is False, res2
        print('PASS 切换剧本期数：先写回工程再切、不误弹未保存、来回切换保留编辑内容', flush=True)
    finally:
        try: path.unlink(missing_ok=True)
        except Exception: pass
        try:
            ev("""async(name)=>{try{await MW.api.deleteProject(name);}catch{} }""", title)
        except Exception: pass
        try:
            ev("""()=>{if(window.__origConfirm)MW.native.confirm=window.__origConfirm;
              if(window.__origToast){MW.toast=window.__origToast;delete window.__origToast;}}""")
        except Exception: pass


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round11-', dir=TMP) as projects:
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
                    ('test_media_volume_persist_and_playback', lambda: test_media_volume_persist_and_playback(page)),
                    ('test_media_rename_sync_and_validation', lambda: test_media_rename_sync_and_validation(page)),
                    ('test_episode_switch_preserves_edits_no_false_prompt', lambda: test_episode_switch_preserves_edits_no_false_prompt(page, projects)),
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
                            page.screenshot(path=str(REPORT / f'round11-{name}.png'))
                        except Exception:
                            pass
                        try:
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.Dialogs.close();}catch{}try{MW.Perf.exit();}catch{}await MW.setMode('pro');MW.Editor.setMode('script');}")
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
        (REPORT / 'round11.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round11: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
