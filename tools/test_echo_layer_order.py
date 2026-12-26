"""回声工坊图层顺序基准：普通模式角色预览 + 舞台/缩略图绘制顺序。
验证：
1. 普通模式角色页预览按 config.zorder 叠放 Am1（立绘）与 Bb（默认气泡），与回声 CTBPreviewCanvas 一致；
2. 舞台绘制严格按 zorder 顺序（气泡在立绘前 / 立绘在气泡前均可）；
3. zorder 缺失或为空时按回声默认补齐，不再写出空顺序。"""
import os, re, socket, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend
SERVER = default_server(ROOT)
FRONT = default_frontend(ROOT)
OUT = Path(os.environ['MW_TEST_OUT']) if os.getenv('MW_TEST_OUT') else None
if OUT:
    OUT.mkdir(parents=True, exist_ok=True)

DEFAULT = ['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS', 'Bb', 'BbS']
BEHIND = ['BG2', 'BG1', 'Bb', 'BbS', 'Am3', 'Am2', 'Am1', 'AmS']


def expand(z):
    out = []
    def push(x):
        if x not in out:
            out.append(x)
    exp_ams = any(re.fullmatch(r'AmS[1-8]', x) for x in z)
    exp_bbs = any(re.fullmatch(r'BbS[1-8]', x) for x in z)
    dyn = {int(m.group(1)) for x in z for m in [re.fullmatch(r'Am([1-9]|10)', x)] if m}
    anydyn = bool(dyn)
    pushed = False
    for layer in z:
        if anydyn and not pushed and re.fullmatch(r'Am([1-9]|10)', layer):
            for n in range(10, 3, -1):
                if n not in dyn:
                    push(f'Am{n}')
            pushed = True
        if layer == 'AmS':
            if exp_ams:
                push('AmS1')
            else:
                for n in range(1, 9):
                    push(f'AmS{n}')
        elif layer == 'BbS':
            if exp_bbs:
                push('BbS1')
            else:
                for n in range(1, 9):
                    push(f'BbS{n}')
        else:
            push(layer)
    return out


EXPANDED_DEFAULT = expand(DEFAULT)
EXPANDED_BEHIND = expand(BEHIND)


def shot(page, name, locator='#enCanvas'):
    if not OUT:
        return
    try:
        page.locator(locator).screenshot(path=str(OUT / name))
    except Exception:
        page.screenshot(path=str(OUT / name))


def order_contract(page):
    r = page.evaluate('''()=>{
      const E=MW.EchoOrder;
      return {
        D:E.DEFAULT_ZORDER,
        empty:E.list({config:{zorder:[]}}),
        missing:E.list({}),
        def:E.previewLayers({config:{}}),
        behind:E.previewLayers({config:{zorder:['BG2','BG1','Bb','BbS','Am3','Am2','Am1','AmS']}}),
        onlyBb:E.previewLayers({config:{zorder:['BG2','Bb']}}),
        phDef:E.stagePhases({config:{}}).map(p=>p.key),
        phBehind:E.stagePhases({config:{zorder:['BG2','BG1','Bb','BbS','Am3','Am2','Am1','AmS']}}).map(p=>p.key),
        phMid:E.stagePhases({config:{zorder:['BG2','BG1','Am3','Am2','Am1','Bb','AmS','BbS']}}).map(p=>p.key),
        phNoBb:E.stagePhases({config:{zorder:['BG2','BG1','Am3','Am2','Am1','AmS']}}).map(p=>p.key),
        phFiltered:E.stagePhases({config:{zorder:['BG2','Foo','Bb','Am11']}}).map(p=>p.key),
        phAm10:E.stagePhases({config:{zorder:['BG2','Am10','Am2','AmS3','BbS2']}}).map(p=>p.key),
        eff:E.effective({config:{}}),
        sKernel:E.spriteLayer({layer:'Am2',slot:0,persistent:false}),
        sFallbackAmS:E.spriteLayer({slot:2,persistent:true}),
        sFallbackAm1:E.spriteLayer({slot:0,persistent:false}),
        sFallbackAm2:E.spriteLayer({slot:1,persistent:false}),
        bKernel:E.bubbleLayer({layer:'BbS3',persistent:false}),
        bFallbackBb:E.bubbleLayer({persistent:false}),
        bFallbackBbS:E.bubbleLayer({persistent:true}),
      };
    }''')
    assert r['D'] == DEFAULT and r['empty'] == DEFAULT and r['missing'] == DEFAULT, r
    assert r['def'] == ['char', 'bubble'], r
    assert r['behind'] == ['bubble', 'char'], r
    assert r['onlyBb'] == ['bubble'], r
    assert r['eff'] == EXPANDED_DEFAULT, r
    assert r['phDef'] == EXPANDED_DEFAULT, r
    assert r['phBehind'] == EXPANDED_BEHIND, r
    assert r['phMid'] == expand(['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'Bb', 'AmS', 'BbS']), r
    assert r['phNoBb'] == expand(['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS']), r
    assert r['phFiltered'] == ['BG2', 'Bb'], r
    assert r['phAm10'] == expand(['BG2', 'Am10', 'Am2', 'AmS3', 'BbS2']), r
    assert r['sKernel'] == 'Am2' and r['sFallbackAmS'] == 'AmS3' and r['sFallbackAm1'] == 'Am1' and r['sFallbackAm2'] == 'Am2', r
    assert r['bKernel'] == 'BbS3' and r['bFallbackBb'] == 'Bb' and r['bFallbackBbS'] == 'BbS1', r
    print('PASS 图层顺序契约：回声默认 / 扩展槽位 / 角色预览 / 舞台逐层排序', flush=True)


def set_zorder(page, z):
    page.evaluate('''async(z)=>{MW.S.doc.config.zorder=z;await MW.compileNow();}''', z)
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
    page.wait_for_timeout(180)


def open_char(page):
    page.evaluate('''async()=>{await MW.setMode('normal');await MWEcho.reload();
      const t=MWEcho.state.tabs.find(x=>x.id==='char-小白');
      if(t)MWEcho.open(t);else MWEcho.open({id:'char-小白',kind:'char',name:'小白'});
    }''')
    page.wait_for_timeout(420)
    page.wait_for_selector('#cvInner .cv-obj[data-echo-layer]')


def layer_info(page):
    return page.evaluate('''()=>{
      const nodes=[...document.querySelectorAll('#cvInner .cv-obj[data-echo-layer]')];
      const rects=Object.fromEntries(nodes.map(n=>[n.dataset.echoLayer,n.getBoundingClientRect().toJSON()]));
      let top=null;
      if(rects.Am1&&rects.Bb){
        const a=rects.Am1,b=rects.Bb;
        const x1=Math.max(a.left,b.left),x2=Math.min(a.right,b.right),y1=Math.max(a.top,b.top),y2=Math.min(a.bottom,b.bottom);
        if(x2>x1+4&&y2>y1+4){
          const hits=document.elementsFromPoint((x1+x2)/2,(y1+y2)/2);
          for(const h of hits){const o=h.closest&&h.closest('.cv-obj[data-echo-layer]');if(o){top=o.dataset.echoLayer;break;}}
        }
      }
      return {order:nodes.map(n=>n.dataset.echoLayer),top,rects};
    }''')


def normal_preview(page):
    # 默认顺序：背景 -> 立绘 -> 气泡，回声 CTBPreviewCanvas 中默认气泡压在立绘上方
    set_zorder(page, DEFAULT)
    open_char(page)
    info = layer_info(page)
    assert info['order'] == ['Am1', 'Bb'], info
    assert info['top'] == 'Bb', info
    shot(page, '普通模式-默认顺序-气泡在立绘上方.png')

    # 图层顺序改成「背景->气泡->立绘」：默认气泡在立绘后面
    set_zorder(page, BEHIND)
    open_char(page)
    info = layer_info(page)
    assert info['order'] == ['Bb', 'Am1'], info
    assert info['top'] == 'Am1', info
    shot(page, '普通模式-气泡在立绘下方.png')

    # 只写 Bb（不写 Am1）：按回声 CTB 预览只画写到的层
    set_zorder(page, ['BG2', 'Bb'])
    open_char(page)
    info = layer_info(page)
    assert info['order'] == ['Bb'], info

    # zorder 为空：加载/编译时补成回声默认，不写出空顺序
    page.evaluate('''async()=>{MW.S.doc.config.zorder=[];await MW.compileNow();}''')
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
    got = page.evaluate('MW.S.doc.config.zorder')
    assert got == DEFAULT, got
    open_char(page)
    info = layer_info(page)
    assert info['order'] == ['Am1', 'Bb'] and info['top'] == 'Bb', info
    print('PASS 普通模式角色预览：默认气泡在上 / 立绘在上 / 自定义缺层 / 空顺序补齐', flush=True)


def bubble_text_style(page):
    # 回声风格气泡的测试文本：字形/字号必须真正生效（字体栈引号不能截断 style 属性）
    page.evaluate(r'''async()=>{
      const doc=MW.S.doc;
      doc.media += `\n测试标题 = Text(fontsize=40,line_limit=12,color=(255,255,255,255))\n测试主文 = RichText(fontsize=40,line_limit=20,color=(36,41,47,255))\n测试气泡 = Bubble(filepath='empty',Main_Text=$测试主文,Header_Text=$测试标题,pos=(100,150),mt_pos=(120,90),ht_pos=(30,20),line_distance=1.5,line_num_est=7,align='left',vertical_align='top')`;
      doc.chars += '\n甲\tdefault\tliu\t测试气泡';
      doc.rgl += '\n[甲]:测试气泡文字大小检查';
      doc.config.zorder=['BG2','BG1','Am3','Am2','Am1','AmS','Bb','BbS'];
      await MW.compileNow();
      await MW.setMode('normal');await MWEcho.reload();
      MWEcho.open({id:'char-甲',kind:'char',name:'甲'});
    }''')
    page.wait_for_selector('#cvInner .cv-bubble-text')
    page.wait_for_timeout(250)
    info = page.evaluate('''()=>{
      const nodes=[...document.querySelectorAll('#cvInner .cv-obj[data-echo-layer]')];
      const main=document.querySelectorAll('#cvInner .cv-bubble-text')[0];
      const cs=main?getComputedStyle(main):null;
      const kids=main?[...main.querySelectorAll('div')].map(d=>({fs:getComputedStyle(d).fontSize,lh:getComputedStyle(d).lineHeight})):[];
      return {order:nodes.map(n=>n.dataset.echoLayer),fs:cs&&cs.fontSize,lh:cs&&cs.lineHeight,
        styleAttr:main?main.getAttribute('style'):'',lines:kids.length,firstLine:kids[0]||null,
        styleOk:!!cs&&cs.fontSize==='40px'&&cs.lineHeight==='60px'};
    }''')
    assert info['order'] == ['Am1', 'Bb'], info
    assert info['styleOk'], info
    assert info['lines'] == 6 and info['firstLine']['fs'] == '40px' and info['firstLine']['lh'] == '60px', info
    assert 'font-size: 40px' in info['styleAttr'] or 'font-size:40px' in info['styleAttr'], info
    shot(page, '普通模式-气泡测试文本40px.png')
    print('PASS 普通模式回声气泡测试文本：字号 40px / 行高 60px / 6 行正常显示', flush=True)


def wait_images(page, keys):
    page.evaluate('''async(keys)=>{
      for(let k=0;k<80;k++){
        const ok=keys.every(key=>{const r=MW.Stage.compositeTools.getImage(key);return r&&r.ready&&r.img&&r.img.naturalWidth>0;});
        if(ok)return true;
        await new Promise(r=>setTimeout(r,50));
      }
      throw Error('测试立绘未加载：'+keys.join(','));
    }''', keys)


def stage_trace(page):
    set_zorder(page, DEFAULT)
    page.evaluate('''async()=>{await MW.setMode('pro');await MW.Stage.settle(3000);}''')
    page.wait_for_timeout(300)
    wait_images(page, ['bai-normal'])

    def events(z):
        set_zorder(page, z)
        return page.evaluate('''async()=>{
          const seg=MW.S.tl.segments.find(s=>s.dialogue&&/门是虚掩/.test(String(s.dialogue.text||''))&&s.frames>0);
          if(!seg)throw Error('找不到测试台词');
          const dest=document.createElement('canvas');dest.width=480;dest.height=270;
          const proto=CanvasRenderingContext2D.prototype,di=proto.drawImage,ft=proto.fillText,ev=[];
          try{
            // 证明确实画到了舞台离屏画布（proof 先画到内部缓冲，再整体贴到 dest）
            proto.drawImage=function(img,...a){
              if(img&&this.canvas!==dest&&this.canvas.width===480&&this.canvas.height===270&&/bai-normal/.test(String(img.src||'')))ev.push('sprite');
              return di.apply(this,[img,...a]);
            };
            proto.fillText=function(t,x,y,...a){
              if(this.canvas!==dest&&this.canvas.width===480&&this.canvas.height===270&&['门','是','虚','掩'].includes(String(t)))ev.push('bubble');
              return ft.call(this,t,x,y,...a);
            };
            MW.Stage.proof(dest,MW.S.doc,MW.S.tl,seg.start+2);
          }finally{proto.drawImage=di;proto.fillText=ft;}
          return {ev,firstSprite:ev.indexOf('sprite'),firstBubble:ev.indexOf('bubble')};
        }''')

    front = events(DEFAULT)
    assert front['firstSprite'] >= 0 and front['firstBubble'] >= 0, front
    assert front['firstSprite'] < front['firstBubble'], ('默认顺序应先画立绘再画气泡', front)
    behind = events(BEHIND)
    assert behind['firstSprite'] >= 0 and behind['firstBubble'] >= 0, behind
    assert behind['firstBubble'] < behind['firstSprite'], ('气泡在立绘下方时应先画气泡', behind)
    mid = events(['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'Bb', 'AmS', 'BbS'])
    assert mid['firstSprite'] < mid['firstBubble'], mid
    set_zorder(page, DEFAULT)
    print('PASS 舞台绘制顺序：默认 立绘→气泡；气泡在下 气泡→立绘；自定义夹层按 zorder', flush=True)


def three_slots(page):
    # 内核逐槽位图层：甲/乙/丙 -> Am1/Am2/Am3，<animation> -> AmS；舞台按 zorder 逐槽位绘制
    page.evaluate(r'''async()=>{
      const doc=MW.S.doc;
      doc.media += `\nAnimA = Animation(filepath='bai-normal',pos=(80,80))\nAnimB = Animation(filepath='hei-normal',pos=(520,80))\nAnimC = Animation(filepath='bai-angry',pos=(960,80))\nAnimS = Animation(filepath='hei-think',pos=(200,420))`;
      doc.chars += '\n甲\tdefault\tAnimA\tNA\tNA\t0\t0\t甲\tNA\n乙\tdefault\tAnimB\tNA\tNA\t0\t0\t乙\tNA\n丙\tdefault\tAnimC\tNA\tNA\t0\t0\t丙\tNA';
      doc.rgl += '\n<animation>:AnimS\n[甲,乙,丙]:三人层序测试';
      doc.config.zorder=['BG2','BG1','Am3','Am2','Am1','AmS','Bb','BbS'];
      await MW.compileNow();
    }''')
    page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
    info = page.evaluate('''()=>{
      const seg=MW.S.tl.segments.find(s=>s.dialogue&&String(s.dialogue.text||'').includes('三人层序测试')&&s.frames>0);
      if(!seg)throw Error('找不到三人同屏段');
      const layers=Object.fromEntries(seg.scene.sprites.map(s=>[s.name,s.layer]));
      return {start:seg.start+2,layers};
    }''')
    assert info['layers'].get('甲') == 'Am1' and info['layers'].get('乙') == 'Am2' and info['layers'].get('丙') == 'Am3', info
    assert info['layers'].get('AnimS') == 'AmS1', info
    page.evaluate('''()=>{
      const seg=MW.S.tl.segments.find(s=>s.dialogue&&String(s.dialogue.text||'').includes('三人层序测试')&&s.frames>0);
      MW.Stage.prepareSeg(seg);
    }''')
    wait_images(page, ['bai-normal','hei-normal','bai-angry','hei-think'])

    def order(z):
        set_zorder(page, z)
        return page.evaluate('''(t)=>{
          const dest=document.createElement('canvas');dest.width=480;dest.height=270;
          const proto=CanvasRenderingContext2D.prototype,di=proto.drawImage,ev=[];
          const names={'bai-normal':'甲','hei-normal':'乙','bai-angry':'丙','hei-think':'AnimS'};
          try{
            proto.drawImage=function(img,...a){
              const src=String(img&&img.src||'');
              if(this.canvas!==dest&&this.canvas.width===480&&this.canvas.height===270){
                for(const [k,name] of Object.entries(names)) if(src.includes(k+'.png')) ev.push(name);
              }
              return di.apply(this,[img,...a]);
            };
            MW.Stage.proof(dest,MW.S.doc,MW.S.tl,t);
          }finally{proto.drawImage=di;}
          return ev;
        }''', info['start'])

    # 默认顺序 Am3->Am2->Am1->AmS：绘制顺序从最底层丙(Am3)开始，主角色甲(Am1)在上
    got = order(DEFAULT)
    assert got == ['丙', '乙', '甲', 'AnimS'], ('默认顺序应 Am3→Am2→Am1→AmS', got)
    # 自定义顺序：Am1→Am2→AmS→Am3
    got = order(['BG2', 'BG1', 'Am1', 'Bb', 'Am2', 'AmS', 'Am3', 'BbS'])
    assert got == ['甲', '乙', 'AnimS', '丙'], ('自定义 zorder 未逐槽位执行', got)
    # zorder 里没写的层不绘制
    got = order(['BG2', 'BG1', 'Am1', 'AmS'])
    assert got == ['甲', 'AnimS'], ('缺失层不应绘制', got)
    set_zorder(page, DEFAULT)
    print('PASS 舞台逐槽位叠放：默认 Am3→Am2→Am1→AmS / 自定义交错 / 缺层不画', flush=True)


def ways(page):
    # BbS 常驻气泡与 Bb 的相对顺序也按 zorder，Am 槽位保持各自位置
    r = page.evaluate('''()=>{
      const ph=MW.EchoOrder.stagePhases({config:{zorder:['BG2','BG1','BbS1','Bb','Am3','Am2','Am1','AmS1']}}).map(p=>p.key);
      return ph;
    }''')
    assert r.index('BbS1') < r.index('Bb') < r.index('Am3') < r.index('Am2') < r.index('Am1') < r.index('AmS1'), r
    print('PASS BbS / Bb / Am1 / Am2 / Am3 / AmS 任意相对顺序排序正确', flush=True)


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=pro&shot=layerorder'
    with tempfile.TemporaryDirectory(prefix='layerorder-', dir=TMP) as projects:
        proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                                cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(120):
                try:
                    urlopen(url, timeout=1).close()
                    break
                except OSError:
                    time.sleep(.1)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='msedge', headless=True)
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(9000)
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn')
                page.evaluate('''async()=>{
                  await MW.replaceProject(()=>MW.api.sample());
                  MW.Skin.use('echo',{save:false});MW.Skin.setTheme('light');
                }''')
                page.wait_for_function('()=>!MW.S.ui.compileBusy', timeout=8000)
                page.wait_for_timeout(400)
                order_contract(page)
                normal_preview(page)
                bubble_text_style(page)
                stage_trace(page)
                three_slots(page)
                ways(page)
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
