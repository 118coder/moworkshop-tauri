# -*- coding: utf-8 -*-
"""2026-12-21 第九轮回归：剧本卡片声音条目（名称 + 时长，最多 3 条）、演出台「结尾还原」、效果栏目带内置预设、
专业素材库窗口外拖入（类型不对提示）+ 右键重命名 / 删除、倍速到 3×、右键定位到源码并高亮整句（专业 / AVG）、
时间轴音效块按音频实际长度铺开、各模式记住自己的位置。
隔离临时服务 / 临时工程 / 本机 Edge；用 MW_TEST_SERVER / MW_TEST_FRONTEND 指定当前版本。
每条用例单独跑：一条失败不影响后面的，失败时截图 + 堆栈写进 qa-report/。
"""
import base64, io, json, math, os, re, socket, struct, subprocess, sys, tempfile, time, traceback, wave, zlib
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
    url = f'http://127.0.0.1:{port}/'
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


def full_tracks(page):
    """展开全轨道（层级普通轨道默认折叠分组）。"""
    btn = page.locator('#tlModeSeg button[data-tl="pro"]')
    if btn.count():
        btn.click()
    page.wait_for_function("()=>MW.S.ui.timelineMode==='pro'")
    page.wait_for_timeout(120)


def wav_bytes(seconds, rate=22050):
    """一段正弦波 WAV：时长精确到采样点，给「按实际长度」的检查用。"""
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(b''.join(struct.pack('<h', int(8000 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(int(seconds * rate))))
    return buf.getvalue()


def png_bytes(w=2, h=2):
    """一张合法的小 PNG（素材库会先解码验证图片内容）。"""
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = b''.join(b'\x00' + b'\xff\x00\x00' * w for _ in range(h))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')


def b64(data):
    return base64.b64encode(data).decode('ascii')


def upload(page, name, data):
    """走应用自己的上传口把文件放进素材库，返回素材路径。"""
    r = page.evaluate("""async ({name,b64})=>{
      const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
      const res=await fetch('/api/media/upload?name='+encodeURIComponent(name),{method:'POST',headers:{'X-MW-Video':'1'},body:bin});
      return await res.json();
    }""", {'name': name, 'b64': b64(data)})
    assert r.get('ok') and r.get('path'), r
    return r['path'].replace('\\', '/')


def drop_files(page, selector, files, hover_only=False):
    """从窗口外拖文件进来：files = [(文件名, MIME, base64)]。hover_only 只悬停不松手。"""
    page.evaluate("""async ([selector,files,hoverOnly])=>{
      const target=document.querySelector(selector);
      if(!target)throw new Error('找不到 '+selector);
      const dt=new DataTransfer();
      for(const [name,type,b64] of files){
        const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
        dt.items.add(new File([bin],name,{type}));
      }
      const init={bubbles:true,cancelable:true,dataTransfer:dt};
      target.dispatchEvent(new DragEvent('dragenter',init));
      target.dispatchEvent(new DragEvent('dragover',init));
      if(!hoverOnly)target.dispatchEvent(new DragEvent('drop',init));
      await new Promise(r=>setTimeout(r,60));
    }""", [selector, files, hover_only])


def wait_toast(page, needle, timeout=9000):
    page.wait_for_function("(needle)=>[...document.querySelectorAll('#toastRoot .toast')].some(e=>e.innerText.includes(needle))", arg=needle, timeout=timeout)


def lines(page):
    return page.evaluate("()=>MW.lines()")


def errors(page):
    return page.evaluate("()=>((MW.S.diags&&MW.S.diags.errors)||[]).map(e=>e.code+' '+e.message)")


def enter_stage(page, anchor):
    """进演出台，锚点放在第 anchor 句台词上。"""
    ev = page.evaluate
    ev("async(n)=>{MW.pause();MW.selectLine(n,{seek:false});await MW.setMode('stage');}", anchor)
    page.wait_for_function("()=>MW.Composer.active", timeout=10000)
    ev("async()=>{await MW.Composer.quick();}")
    page.wait_for_function("()=>MW.Perf.catalog && document.querySelector('#perfLib [data-pf-group=camera]')", timeout=15000)
    page.wait_for_timeout(150)


# ---------------------------------------------------------------- 用例 ----------------------------------------------------------------

def test_sound_chips(page, sounds):
    """剧本卡片：本句有音效就列出名称和时长（最多 3 条，多的折成 +N），不再是一个数字角标。"""
    ev = page.evaluate
    rgl = '\n'.join([
        '[柳在宽]:第一句没有声音。',
        '[柳在宽]:第二句一个声音{长音}',
        '[柳在宽]:第三句四个声音{长音}{短音}{长音;6}{短音;12}',
        '',
    ])
    fresh(page, rgl=rgl, media=sounds['media'], chars=CHARS)
    ev("async()=>{await MW.setMode('pro');MW.Editor.setMode('script');}")
    page.wait_for_selector('#scriptList .srow[data-line="3"] .srow-sounds .srow-snd')
    # 时长是异步量出来的：等到卡片上写出 2.5s
    page.wait_for_function("""()=>[...document.querySelectorAll('#scriptList .srow[data-line="3"] .srow-snd .dur')].some(d=>d.textContent.includes('2.5s'))""", timeout=15000)
    info = ev("""()=>[2,3].map(n=>[...document.querySelectorAll(`#scriptList .srow[data-line="${n}"] .srow-sounds .srow-snd`)]
      .map(c=>({name:(c.querySelector('b')||{}).textContent||'',dur:(c.querySelector('.dur')||{}).textContent||'',voice:c.classList.contains('is-voice'),more:c.classList.contains('is-more'),title:c.title||''})))""")
    two, three = info
    assert len(two) == 1 and two[0]['name'] == '长音' and two[0]['dur'].strip() == '· 2.5s', two
    assert '音效：长音' in two[0]['title'] and not two[0]['voice'], two
    assert [c['name'] for c in three] == ['长音', '短音', '长音', '+1'], three
    assert [c['dur'].strip() for c in three[:3]] == ['· 2.5s', '· 0.8s', '· 2.5s'], three
    assert three[3]['more'] and '短音' in three[3]['title'], three
    assert ev("()=>document.querySelector('#scriptList .srow[data-line=\"1\"] .srow-sounds')") is None, '没有声音的句子不画声音条目'
    assert '🔊' not in page.locator('#scriptList').inner_text(), '旧的数字角标应已去掉'
    # 改了这一句的声音，卡片跟着变
    ev("async()=>{await MW.replaceLine(2,'[柳在宽]:第二句没有声音了。','去掉音效');}")
    idle(page)
    page.wait_for_function("()=>!document.querySelector('#scriptList .srow[data-line=\"2\"] .srow-sounds')", timeout=8000)
    print('PASS 剧本卡片列出本句声音的名称和时长（最多 3 条，其余 +N）', flush=True)


def test_timeline_sfx_length(page, sounds):
    """专业时间轴音效层：声音块按音频实际长度铺开，不再是一条细线。"""
    ev = page.evaluate
    rgl = '\n'.join([f'[柳在宽]:第 {i} 句比较长一些，用来测试音效块的长度。' for i in range(1, 31)] + [''])
    fresh(page, rgl=rgl, media=sounds['media'], chars=CHARS)
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_timeout(200)
    full_tracks(page)
    ev("async()=>{await MW.replaceLine(2,'[柳在宽]:第 2 句比较长一些，用来测试音效块的长度。{长音}','加音效');}")
    idle(page)
    page.wait_for_function("""()=>{const c=document.querySelector('.tl-lane[data-lane="sfx"] .clip.sfx');return c&&parseFloat(c.style.width)>120;}""", timeout=15000)
    geo = ev("""()=>{const c=document.querySelector('.tl-lane[data-lane="sfx"] .clip.sfx');
      return {w:parseFloat(c.style.width),zoom:Number(localStorage.getItem('mw.tlZoom'))||74,title:c.title||'',name:(c.textContent||'').trim()};}""")
    assert abs(geo['w'] - geo['zoom'] * 2.5) <= 2, geo
    assert '2.5s' in geo['title'] and '长音' in geo['title'], geo
    print('PASS 时间轴音效块按音频实际长度铺开（2.5 秒的音效 = 2.5 秒宽）', geo, flush=True)


def test_restore_at_end(page):
    """演出台「结尾还原」：开关只给会留下画面的演出；打开后补复位行，复位行跟演出一起撤；滤镜写回演出前的值。"""
    ev = page.evaluate
    rgl = '\n'.join(['<background>:bg_street', '<fx:fx.blur>:amount=(0.25,0.25)',
                     '[柳在宽]:第一句台词。', '[柳在宽]:第二句台词。', '[柳在宽]:第三句台词。', ''])
    fresh(page, rgl=rgl, chars=CHARS)
    enter_stage(page, 4)
    page.locator('#perfLib [data-pf-group=camera]').click()
    page.wait_for_selector('#perfLib [data-pf-pick="fx:camera.push"]')
    page.locator('#perfLib [data-pf-pick="fx:camera.push"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('<fx:camera.push>'))", timeout=10000)
    idle(page)
    sw = page.locator('#perfParams [data-pf-restore]')
    assert sw.count() == 1 and sw.get_attribute('aria-checked') == 'false', '推镜头结束后画面会留着，应有「结尾还原」开关'
    # 自己会退场的演出（震屏）不给开关
    page.locator('#perfLib [data-pf-pick="fx:camera.shake"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('<fx:camera.shake>'))", timeout=10000)
    idle(page)
    assert page.locator('#perfParams [data-pf-restore]').count() == 0, '震屏自己会恢复，不显示结尾还原'
    page.locator('#perfLib [data-pf-pick="fx:camera.push"]').click()
    page.wait_for_function("()=>MW.lines().some(l=>l.includes('<fx:camera.push>')) && !MW.lines().some(l=>l.includes('<fx:camera.shake>'))", timeout=10000)
    idle(page)
    # 打开开关：紧跟演出补一行「复位镜头」，定在演出结束那一刻
    page.locator('#perfParams [data-pf-restore]').click()
    page.wait_for_function("()=>MW.lines().some(l=>/<fx:camera.reset>:time=\\(\\d+,\\d+\\)/.test(l))", timeout=10000)
    idle(page)
    ls = lines(page)
    i = next(k for k, l in enumerate(ls) if '<fx:camera.push>' in l)
    m = re.search(r'time=\((\d+),(\d+)\)', ls[i])
    assert m and m.group(1) == '0', ls[i]
    end = int(m.group(2))
    assert ls[i + 1] == f'<fx:camera.reset>:time=({end},{end + 1})', ls[i:i + 2]
    assert not errors(page), errors(page)
    assert page.locator('#perfParams [data-pf-restore]').get_attribute('aria-checked') == 'true'
    assert page.locator('#perfView .pf-trial.is-restore').count() >= 1, '试用条里应列出结尾还原'
    # 撤销上一条：演出和它的复位行一起走
    page.locator('#perfParams [data-pf-act=trial-undo]').click()
    page.wait_for_function("()=>!MW.lines().some(l=>l.includes('<fx:camera.reset>')) && !MW.lines().some(l=>l.includes('<fx:camera.push>'))", timeout=10000)
    idle(page)
    # 开关开着时作为之后新加演出的默认：滤镜之前开着 0.25，这一句结束后写回 0.25（复位行放在这一句台词后面）
    page.locator('#perfLib [data-pf-group=lens]').click()
    page.wait_for_selector('#perfLib [data-pf-pick="fx:fx.blur"]')
    page.locator('#perfLib [data-pf-pick="fx:fx.blur"]').click()
    page.wait_for_function("()=>MW.lines().filter(l=>l==='<fx:fx.blur>:amount=(0.25,0.25)').length===2", timeout=12000)
    idle(page)
    ls = lines(page)
    own = next(k for k, l in enumerate(ls) if l.startswith('<fx:fx.blur>') and l != '<fx:fx.blur>:amount=(0.25,0.25)')
    dlg = next(k for k, l in enumerate(ls) if l.startswith('[柳在宽]:第二句'))
    back = max(k for k, l in enumerate(ls) if l == '<fx:fx.blur>:amount=(0.25,0.25)')
    assert own < dlg < back, ls
    assert not errors(page), errors(page)
    # 关掉开关：复位行撤掉
    page.locator('#perfParams [data-pf-restore]').click()
    page.wait_for_function("()=>MW.lines().filter(l=>l==='<fx:fx.blur>:amount=(0.25,0.25)').length===1", timeout=10000)
    idle(page)
    assert page.locator('#perfParams [data-pf-restore]').get_attribute('aria-checked') == 'false'
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_function("()=>MW.S.mode==='pro'", timeout=8000)
    print('PASS 演出台「结尾还原」：开关 / 复位行紧跟演出 / 一起撤销 / 滤镜写回演出前的值', flush=True)


def test_presets_in_columns(page):
    """演出台各效果栏目带上基于这类效果的内置 / 自存预设，栏目计数跟着变；「我的预设」里内置的仍只读。"""
    ev = page.evaluate
    fresh(page, rgl='\n'.join(['<background>:bg_street', '[柳在宽]:第一句台词。', '[柳在宽]:第二句台词。', '']), chars=CHARS)
    enter_stage(page, 2)
    cat = ev("()=>({effects:MW.Perf.catalog.effects.map(e=>({id:e.id,group:e.group})),items:MW.Perf.catalog.items.filter(i=>i.kind!=='command').map(i=>({id:i.id,effectId:i.effectId,builtIn:!!i.builtIn}))})")
    group_of = {e['id']: e['group'] for e in cat['effects']}
    for g in ('particle', 'lens', 'camera', 'curtain'):
        page.locator(f'#perfLib [data-pf-group={g}]').click()
        page.wait_for_timeout(120)
        fx = page.locator('#perfLib .pf-item[data-pf-pick^="fx:"]').count()
        preset = page.locator('#perfLib .pf-item[data-pf-pick^="preset:"]').count()
        want_fx = len([e for e in cat['effects'] if e['group'] == g])
        want_preset = len([i for i in cat['items'] if group_of.get(i['effectId']) == g])
        assert (fx, preset) == (want_fx, want_preset), (g, fx, preset, want_fx, want_preset)
        badge = int(page.locator(f'#perfLib [data-pf-group={g}] .n').inner_text())
        assert badge == want_fx + want_preset, (g, badge)
        assert preset > 0, (g, '这一栏应有内置预设')
    # 预设排在效果后面；点一个预设能插进剧本
    page.locator('#perfLib [data-pf-group=particle]').click()
    page.wait_for_timeout(120)
    kinds = ev("()=>[...document.querySelectorAll('#perfLib .pf-item')].map(b=>b.dataset.pfPick.split(':')[0])")
    assert kinds == sorted(kinds, key=lambda k: k == 'preset'), kinds
    page.locator('#perfLib .pf-item[data-pf-pick^="preset:"]').first.click()
    page.wait_for_function("()=>MW.lines().some(l=>l.startsWith('<fx:particle.'))", timeout=10000)
    idle(page)
    page.locator('#perfLib [data-pf-libtab=presets]').click()
    page.wait_for_selector('#perfLib .pf-saved[data-builtin="1"]')
    assert page.locator('#perfLib .pf-saved[data-builtin="1"]').count() == len([i for i in cat['items'] if i['builtIn']])
    assert page.locator('#perfLib .pf-saved[data-builtin="1"] [data-pf-del]').count() == 0
    ev("async()=>{await MW.setMode('pro');}")
    print('PASS 演出台效果栏目带上内置预设（计数、排序、可插入）', flush=True)


def test_library_drop_and_file_ops(page, projects):
    """专业素材库：窗口外拖文件按文件夹规矩收，类型不对提示「…是音频文件夹，不接收图片」；右键重命名 / 删除会动工程里的文件。"""
    ev = page.evaluate
    fresh(page)
    ev("async()=>{await MW.setMode('pro');MW.S.ui.libTab='audio';MW.Panels.renderLibrary();}")
    page.wait_for_selector('#libBody [data-lib-sec="audio-sfx"] .audio-grid')
    sec = '#libBody [data-lib-sec="audio-sfx"]'
    before = ev("()=>MW.S.doc.media")
    # 拖错类型：悬停就变红提示，松手后说明原因，不导入
    drop_files(page, sec, [('误拖的图片.png', 'image/png', b64(png_bytes()))], hover_only=True)
    hint = ev("()=>{const h=document.querySelector('#libDropHint');return h&&!h.hidden?{blocked:h.classList.contains('is-blocked'),text:h.innerText}:null}")
    assert hint and hint['blocked'] and '不接收图片' in hint['text'] and '是音频文件夹' in hint['text'], hint
    drop_files(page, sec, [('误拖的图片.png', 'image/png', b64(png_bytes()))])
    wait_toast(page, '是音频文件夹，不接收「图片」：误拖的图片.png')
    page.wait_for_timeout(500)
    assert ev("()=>MW.S.doc.media") == before, '拖错类型不应导入'
    assert ev("()=>{const h=document.querySelector('#libDropHint');return !h||h.hidden}"), '松手后提示应收起'
    # 拖对类型：进素材库音效分组，文件落到工程的素材目录
    drop_files(page, sec, [('提示音.wav', 'audio/wav', b64(wav_bytes(0.8)))])
    page.wait_for_function("()=>/(^|\\n)提示音 = Audio\\(/.test(MW.S.doc.media)", timeout=15000)
    idle(page)
    wait_toast(page, '已导入 1 个')
    path = ev("()=>MW.MediaCodec.parseMediaText(MW.S.doc.media).find(m=>m.name==='提示音').args.filepath")
    assert Path(path).is_file() and '/.moworkshop/media/' in path, path
    # 重命名：素材名和文件名一起改
    ev("()=>{window.__prompt=MW.native.prompt;MW.native.prompt=async()=> '翻页声';}")
    try:
        page.locator('#libBody .audio-item[data-act="sfx"]', has_text='提示音').first.click(button='right')
        page.wait_for_selector('#ctxRoot .ctx-menu')
        page.locator('#ctxRoot .ctx-item', has_text='重命名').first.click()
        page.wait_for_function("()=>/(^|\\n)翻页声 = Audio\\(/.test(MW.S.doc.media) && !/(^|\\n)提示音 = /.test(MW.S.doc.media)", timeout=12000)
        idle(page)
    finally:
        ev("()=>{MW.native.prompt=window.__prompt;}")
    new_path = ev("()=>MW.MediaCodec.parseMediaText(MW.S.doc.media).find(m=>m.name==='翻页声').args.filepath")
    assert Path(new_path).is_file() and Path(new_path).name == '翻页声.wav' and not Path(path).exists(), (path, new_path)
    # 删除：素材定义和文件一起删
    ev("()=>{window.__confirm=MW.native.confirm;MW.native.confirm=async()=>true;}")
    try:
        page.locator('#libBody .audio-item[data-act="sfx"]', has_text='翻页声').first.click(button='right')
        page.wait_for_selector('#ctxRoot .ctx-menu')
        page.locator('#ctxRoot .ctx-item', has_text='删除').first.click()
        page.wait_for_function("()=>!/(^|\\n)翻页声 = /.test(MW.S.doc.media)", timeout=12000)
        idle(page)
    finally:
        ev("()=>{MW.native.confirm=window.__confirm;}")
    assert not Path(new_path).exists(), '工程里的素材文件应一起删除'
    print('PASS 专业素材库：拖入按文件夹规矩收 / 拖错类型提示 / 右键重命名与删除动到文件', flush=True)


def test_speed_chip(page):
    """预览倍速：0.5 → 1 → 1.5 → 2 → 2.5 → 3，到 3× 后回到 0.5×。"""
    ev = page.evaluate
    fresh(page)
    ev("async()=>{await MW.setMode('pro');MW.S.speed=1;}")
    page.wait_for_timeout(200)
    assert '3×' in (page.locator('#speedChip').get_attribute('title') or '')
    got = []
    for _ in range(6):
        page.locator('#speedChip').click()
        page.wait_for_timeout(80)
        got.append((ev("()=>MW.S.speed"), page.locator('#speedChip').inner_text().strip()))
    assert [g[0] for g in got] == [1.5, 2, 2.5, 3, 0.5, 1], got
    assert got[3][1] == '3.0×' and got[2][1] == '2.5×', got
    print('PASS 预览倍速支持到 3×', got, flush=True)


def test_locate_to_source(page):
    """右键「定位剧本位置」直接落到源码并高亮整句：专业模式落到专业源码，AVG 落到 AVG 源码，普通模式不变。"""
    ev = page.evaluate
    ls = [f'[柳在宽]:第 {i} 句定位测试台词。' for i in range(1, 31)]
    ls.insert(5, '<fx:fx.flash>:time=(0,8)')
    fresh(page, rgl='\n'.join(ls + ['']), chars=CHARS)
    ev("async()=>{await MW.setMode('pro');await MW.compileNow();MW.Editor.setMode('script');MW.selectLine(20,{seek:true});}")
    idle(page)
    page.locator('#scriptList .srow[data-line="20"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot .ctx-item', has_text='定位剧本位置').first.click()
    page.wait_for_function("()=>MW.S.ui.dock==='code' && !document.querySelector('#codeLocateBand').hidden", timeout=10000)
    page.wait_for_timeout(250)
    read = """()=>{const hl=document.querySelector('#codeHighlight'),band=document.querySelector('#codeLocateBand');
      const marks=[...hl.querySelectorAll('span.locate')];
      const first=marks[0]?marks[0].getBoundingClientRect():null,b=band.getBoundingClientRect();
      const cs=getComputedStyle(hl),lh=parseFloat(cs.lineHeight)||21,padTop=parseFloat(cs.paddingTop)||0,h=hl.getBoundingClientRect();
      return {lines:marks.map(s=>[...hl.children].indexOf(s)+1),text:marks.map(s=>s.textContent),
        bandTop:Math.round(b.top),firstTop:first?Math.round(first.top):null,firstBot:first?Math.round(first.bottom):null,
        bandH:Math.round(b.height),lineH:Math.round(lh),expectTop:Math.round(h.top+padTop+(marks.length?[...hl.children].indexOf(marks[0]):0)*lh-hl.scrollTop),
        gutter:[...document.querySelectorAll('#codeGutter .ln.locate')].map(x=>x.textContent),sel:MW.S.selection.line};}"""
    info = ev(read)
    # 第 6 行插了演出指令，所以第 20 行是「第 19 句」
    assert info['sel'] == 20 and info['lines'] == [20] and '第 19 句定位测试台词' in info['text'][0], info
    # 色带正好盖住这一行的行盒（行高 21），整句文字落在色带里
    assert abs(info['bandTop'] - info['expectTop']) <= 2 and info['bandH'] == info['lineH'], info
    assert info['bandTop'] <= info['firstTop'] and info['firstBot'] <= info['bandTop'] + info['bandH'] + 1, info
    assert info['gutter'] == ['20'], info
    # 这一句带着演出行：整句（台词 + 归它的演出行）一起高亮
    ev("()=>{MW.Editor.setMode('script');MW.selectLine(5,{seek:true});}")
    idle(page)
    page.locator('#scriptList .srow[data-line="5"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot .ctx-item', has_text='定位剧本位置').first.click()
    page.wait_for_function("()=>MW.S.ui.dock==='code' && document.querySelectorAll('#codeGutter .ln.locate').length===2", timeout=10000)
    info = ev(read)
    # 源码视图按当前指令显示语言渲染：原文是 <fx:fx.flash>，中文显示是「闪白」
    assert info['lines'] == [5, 6] and ('闪白' in info['text'][1] or 'fx.flash' in info['text'][1]), info
    # AVG：右键定位落到 AVG 自己的源码视图，不跳去专业模式
    ev("async()=>{await MW.setMode('avg');MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk[data-line="8"]')
    page.locator('#avgBlocks .avg-blk[data-line="8"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu')
    page.locator('#ctxRoot .ctx-item', has_text='定位剧本位置').first.click()
    page.wait_for_function("()=>document.querySelectorAll('#avgBlocks .avg-blk-text.locate').length>0", timeout=10000)
    page.wait_for_timeout(200)
    avg = ev("()=>({mode:MW.S.mode,sel:MW.S.selection.line,view:MW.AVG.state.view,lines:[...document.querySelectorAll('#avgBlocks .avg-blk-text.locate')].map(x=>+x.dataset.line)})")
    assert avg['mode'] == 'avg' and avg['view'] == 'text' and avg['sel'] == 8 and avg['lines'] == [8], avg
    # 普通模式：还是原来的行为（停在普通模式的源码上）
    ev("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput:not([readonly])')
    ev("()=>MW.locateScriptLine(4)")
    page.wait_for_timeout(200)
    assert ev("()=>MW.S.mode") == 'normal' and ev("()=>MW.S.selection.line") == 4
    print('PASS 右键定位剧本位置：专业 / AVG 落到各自的源码并高亮整句', flush=True)


def test_mode_memory(page):
    """各模式记住自己的位置：专业停在第 100 句 → 去普通模式改第 3 句（还插了一行）→ 切回专业仍是原来那一句。"""
    ev = page.evaluate
    ls = [f'[柳在宽]:第 {i} 句，用来测试各模式记住自己的位置。' for i in range(1, 121)]
    fresh(page, rgl='\n'.join(ls), chars=CHARS)
    ev("async()=>{await MW.setMode('pro');MW.Editor.setMode('script');MW.selectLine(100,{seek:true});}")
    idle(page)
    page.wait_for_selector('#scriptList .srow[data-line="100"]')
    ev("async()=>{await MW.setMode('normal');MW.insertLineBefore(1,'[柳在宽]:开头新插的一句','测试插入');MW.selectLine(4,{seek:true});}")
    idle(page)
    assert ev("()=>MW.S.selection.line") == 4
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_function("()=>MW.S.selection.line===101", timeout=10000)
    assert '第 100 句' in ev("()=>MW.getLine(101)")
    page.wait_for_selector('#scriptList .srow[data-line="101"]')
    geo = ev("""()=>{const l=document.querySelector('#scriptList'),r=l.querySelector('.srow[data-line="101"]');if(!r)return null;
      const a=l.getBoundingClientRect(),b=r.getBoundingClientRect();return {top:Math.round(b.top-a.top),h:Math.round(a.height)};}""")
    assert geo and -4 <= geo['top'] < geo['h'], ('回到专业模式时第 100 句应出现在列表里', geo)
    # 普通模式再切回去：还是它自己停的第 4 句（原来的第 3 句），没有被专业模式的第 101 句带走
    ev("async()=>{await MW.setMode('normal');}")
    page.wait_for_function("()=>MW.S.selection.line===4", timeout=8000)
    # AVG 同理
    ev("async()=>{await MW.setMode('avg');MW.AVG.enter();}")
    page.wait_for_selector('#avgBlocks .avg-blk')
    ev("()=>{MW.selectLine(50,{seek:true});}")
    idle(page)
    ev("async()=>{await MW.setMode('pro');}")
    page.wait_for_function("()=>MW.S.selection.line===101", timeout=8000)
    ev("async()=>{await MW.setMode('avg');}")
    page.wait_for_function("()=>MW.S.selection.line===50", timeout=8000)
    print('PASS 各模式记住自己的位置（专业 / 普通 / AVG 互不干扰，行号跟着增删迁移）', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round9-', dir=TMP) as projects:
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
                page.goto(url + '?mode=pro', wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate("()=>{try{MW.Dialogs.close();}catch{}MW.Skin.setTheme('light');}")
                idle(page)
                # 两段定长的音效给卡片条目和时间轴用
                long = upload(page, 'long.wav', wav_bytes(2.5))
                short = upload(page, 'short.wav', wav_bytes(0.8))
                sounds = {'media': '\n'.join([
                    f"长音 = Audio(filepath='{long}',volume=100)",
                    f"短音 = Audio(filepath='{short}',volume=100)",
                ])}
                tests = [
                    ('test_sound_chips', lambda: test_sound_chips(page, sounds)),
                    ('test_timeline_sfx_length', lambda: test_timeline_sfx_length(page, sounds)),
                    ('test_restore_at_end', lambda: test_restore_at_end(page)),
                    ('test_presets_in_columns', lambda: test_presets_in_columns(page)),
                    ('test_library_drop_and_file_ops', lambda: test_library_drop_and_file_ops(page, projects)),
                    ('test_speed_chip', lambda: test_speed_chip(page)),
                    ('test_locate_to_source', lambda: test_locate_to_source(page)),
                    ('test_mode_memory', lambda: test_mode_memory(page)),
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
                            page.screenshot(path=str(REPORT / f'round9-{name}.png'))
                        except Exception:
                            pass
                        # 收拾现场：关菜单 / 弹窗、回专业模式，别让下一条用例接着烂摊子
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
        (REPORT / 'round9.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round9: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
