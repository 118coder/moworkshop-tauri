"""Actual Canvas positions and drag gestures, in an isolated project root."""
import os, shutil, socket, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TMP'] = os.environ['TEMP'] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend
FRONT = default_frontend(ROOT)
SERVER = default_server(ROOT)


def scene(page):
    if os.getenv('MW_TEST_DOC'):
        page.evaluate('()=>MW.replaceProject(()=>MW.api.load("fixture")).then(()=>true)')
    else:
        page.evaluate(r'''async()=>{
          const {doc}=await MW.api.sample();
          doc.media+=`\n测试字号 = RichText(fontsize=30,line_limit=47,color=(36,41,47,255))
测试框 = Bubble(filepath='empty',Main_Text=$测试字号,pos=(139,695),mt_pos=(147,114),line_distance=1.75,line_num_est=4)
角色甲 = Animation(filepath='empty',pos=(158,195),scale=0.38)
角色乙 = Animation(filepath='empty',pos=(209,212),scale=0.38)\n`;
          doc.chars='Name\tSubtype\tAnimation\tBubble\n甲\tdefault\t角色甲\t测试框\n乙\tdefault\t角色乙\t测试框';
          doc.rgl='<background>:white\n[甲,乙]:'+ '文'.repeat(48)+'[#][b]测试[/b][#]第三行\n<move:角色乙>:(672,212)\n[甲,乙]:移动后';
          await MW.replaceProject(async()=>({doc}));
        }''')
    page.evaluate('''()=>{MW.S.view.quality='full';MW.setStageZoom(1);MW.selectLine(MW.S.tl.segments.find(s=>s.dialogue).line)}''')
    page.wait_for_timeout(850)
    result = page.evaluate(r'''async()=>{
      const segs=MW.S.tl.segments.filter(s=>s.dialogue&&s.frames>0), seg=segs[0];
      const c=document.createElement('canvas');c.width=1920;c.height=1080;
      const paint=()=>MW.Stage.proof(c,MW.S.doc,MW.S.tl,seg.end-1);
      for(const s of segs.slice(0,8))MW.Stage.frameAt(s,s.start);
      paint();await MW.Stage.settle(4000);await document.fonts.ready;
      const proto=CanvasRenderingContext2D.prototype,raw=proto.fillText,rows=new Map();
      try {
        proto.fillText=function(t,x,y,...args){
          const p=this.getTransform().transformPoint({x,y});
          if(this.font.includes('30px')&&p.y>795){const row=rows.get(p.y)||{x:p.x,y:p.y,n:0,font:this.font};row.n+=[...t].length;rows.set(p.y,row);}
          return raw.call(this,t,x,y,...args);
        };paint();
      } finally {proto.fillText=raw;}
      const actors=segs.slice(0,8).flatMap(s=>MW.Stage.frameAt(s,s.start).arranged.filter(a=>a.fit==='natural'&&!a.persistent).map(a=>[s.line,a.source.x,a.source.y,a.x,a.y,a.scale,a.source.scale]));
      const ctx=document.createElement('canvas').getContext('2d');ctx.font=[...rows.values()][0].font;
      const m=ctx.measureText('文');
      return {baseline:695+114+Math.ceil(1.16*30),rows:[...rows.values()],actors,lines:seg.scene.bubbles.map(b=>[b.fontSize,b.lineLimit,b.lineDistance,b.spans.map(s=>s.text).join('').split('\n').map(t=>t.length)])};
    }''')
    print(result,flush=True)
    assert len(result['rows'])==3 and all(abs(r['x']-286)<.01 for r in result['rows']),result
    assert result['actors'] and all(x==u and y==v and k==z for _,x,y,u,v,k,z in result['actors']),result
    assert [r['n'] for r in result['rows']]==([47,20,16] if os.getenv('MW_TEST_DOC') else [48,2,3])
    assert all(abs(r['y']-(result['baseline']+i*52.5))<.01 for i,r in enumerate(result['rows'])),result


def workspace(page):
    page.wait_for_selector('[data-wb-tab=lines]')
    if os.getenv('MW_TEST_DOC'):return
    page.evaluate('async()=>{await MW.replaceProject(()=>MW.api.sample());MW.Skin.use("echo",{save:false});MW.Skin.setTheme("light")}')
    loc=page.locator
    def box(sel):return loc(sel).bounding_box()
    def drag(sel,dx,dy):
        r=box(sel)
        x,y=r['x']+r['width']*.5,r['y']+r['height']*.5
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+dx,y+dy,steps=10)
        page.mouse.up()
        page.wait_for_timeout(175)
    def drop(sel,target,ratio):
        src,dst=box(sel),box(target)
        drag(sel,dst['x']+dst['width']*ratio-src['x']-src['width']*.5,dst['y']+dst['height']*.5-src['y']-src['height']*.5)
    def check_controls():
        bad=page.evaluate('''()=>['playBtn','timeCur','qualitySeg','shotBtn','nextBtn','soundBtn','fitChip','addLineBtn','addFxBtn','findBtn','swWork'].filter(id=>{
          const el=document.getElementById(id),r=el.getBoundingClientRect();
          return !r.width||!el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })''')
        assert not bad,bad
    for w,h in [(900,560),(1920,1080),(1440,900)]:
        page.set_viewport_size({'width':w,'height':h})
        page.wait_for_timeout(350)
        if os.getenv('MW_TEST_OUT'):page.screenshot(path=str(Path(os.environ['MW_TEST_OUT'])/f'剧本对照-{w}.png'))
        check_controls()
    original=page.evaluate('MW.Workbench.snapshot')
    line=page.evaluate('MW.S.selection.line')
    page.evaluate('window.beforeDoc=JSON.stringify(MW.S.doc);window.beforeCanvas=document.querySelector("#stageCanvas");MW.setStageZoom(1.27)')
    loc('#fitChip').click()
    assert page.evaluate('MW.S.view.zoom')==1
    width=box('#scriptDock')['width']
    height=box('#timelineWrap')['height']
    drag('[data-wb-cut="2"]',90,0)
    assert abs(box('#scriptDock')['width']-width-90)<2
    drag('[data-wb-cut="0"]',0,-50)
    assert abs(box('#timelineWrap')['height']-height-50)<2
    check_controls()
    drop('[data-wb-tab=settings]','#scriptDock',.5)
    assert loc('#inspector').is_visible() and not loc('#scriptDock').is_visible()
    loc('[data-wb-tab=lines]').click()
    drop('[data-wb-tab=settings]','#stageArea',.94)
    assert loc('#inspector').is_visible() and loc('#scriptDock').is_visible()
    assert box('#inspector')['x']>box('#stageArea')['x']
    loc('.wb-head:has([data-wb-tab=settings]) [data-wb-float]').click()
    assert page.evaluate('MW.Workbench.snapshot.floating.length')==1
    initial=box('#inspector')['width']
    drag('[data-wb-edge=se]',48,20)
    assert box('#inspector')['width']>initial+40
    loc('#swWork').click()
    loc('[data-wb-part=player]').check()
    assert loc('[data-wb-tab=player]').is_visible()
    loc('[data-wb-part=player]').uncheck()
    loc('[data-wb-part=media]').uncheck()
    assert not loc('#library').is_visible()
    loc('[data-wb-part=media]').check()
    assert loc('#library').is_visible()
    loc('[data-wb-do=close]').click()
    custom=page.evaluate('MW.Workbench.snapshot')
    loc('[data-pro=timeline]').click()
    assert not loc('#library').is_visible() and loc('#inspector').is_visible()
    drag('.wb-divider.y',0,45)
    time_view=page.evaluate('MW.Workbench.snapshot')
    loc('[data-pro=stage]').click()
    assert not loc('.wb-head').count() and loc('#playBtn').is_visible()
    page.keyboard.press('Escape')
    assert page.evaluate('MW.Workbench.snapshot')==time_view
    loc('[data-pro=script]').click()
    assert page.evaluate('MW.Workbench.snapshot')==custom,(page.evaluate('MW.Workbench.snapshot'),custom)
    assert page.evaluate('beforeDoc===JSON.stringify(MW.S.doc)&&beforeCanvas===document.querySelector("#stageCanvas")')
    assert page.evaluate('MW.S.selection.line')==line
    page.reload(wait_until='networkidle')
    page.wait_for_selector('[data-wb-tab=lines]')
    assert page.evaluate('MW.Workbench.snapshot')==custom
    loc('#swWork').click()
    loc('[data-wb-do=reset]').click()
    assert page.evaluate('MW.Workbench.snapshot')==original
    loc('[data-wb-tab=settings]').click()
    loc('#echoRail [data-hit="#library"]').click()
    assert loc('#library').is_visible()
    loc('#swWork').click()
    loc('[data-wb-part=lines]').uncheck()
    loc('[data-wb-do=close]').click()
    loc('#echoRail [data-hit="#scriptDock"]').click()
    assert loc('#codeInput').is_visible()
    print('PASS dock, group, float, resize, panel toggles, fit, independent profiles, unchanged doc, reload, reset')


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        port=s.getsockname()[1]
    url=f'http://127.0.0.1:{port}/?mode=pro&shot=free'
    with tempfile.TemporaryDirectory(prefix='free-',dir=TMP) as projects:
        if os.getenv('MW_TEST_DOC'):
            fixture=Path(projects)/'fixture'
            fixture.mkdir()
            shutil.copyfile(os.environ['MW_TEST_DOC'],fixture/'project.json')
        proc=subprocess.Popen([str(SERVER),'--port',str(port),'--frontend',str(FRONT),'--projects',projects],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for _ in range(120):
                try:
                    urlopen(url,timeout=1).close()
                    break
                except OSError:time.sleep(.1)
            with sync_playwright() as pw:
                browser=pw.chromium.launch(channel='msedge',headless=True)
                page=browser.new_page(viewport={'width':1440,'height':900})
                errors=[]
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.set_default_timeout(6500)
                page.goto(url,wait_until='networkidle')
                scene(page)
                workspace(page)
                assert not errors,errors
                browser.close()
        finally:
            proc.terminate()
            proc.wait(timeout=10)


if __name__=='__main__':run()
