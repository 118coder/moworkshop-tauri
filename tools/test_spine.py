"""Spine UI, project round-trip, dialogue clock and offline frame checks.
MW_SPINE_SAMPLE optionally points to the local 3.7 IDLE/LAUGH/HATE sample.
"""
import os, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
import test_round31 as base


def fixture(page):
    # Self-contained atlas and two skins, no copyrighted sample files in CI.
    page.evaluate(r'''async(version)=>{
      const cv=document.createElement('canvas');cv.width=64;cv.height=96;
      const g=cv.getContext('2d');g.fillStyle='#ffd870';g.fillRect(8,6,48,80);
      g.fillStyle='#225544';g.fillRect(15,14,12,8);
      const png=await new Promise(r=>cv.toBlob(r));
      const atlas=`test.png
size: 64,96
format: RGBA8888
filter: Linear,Linear
repeat: none
figure
  rotate: false
  xy: 0,0
  size: 64,96
  orig: 64,96
  offset: 0,0
  index: -1`;
      const skin=(name,color)=>({name,attachments:{body:{figure:{width:64,height:96,color}}}});
      const field=Number(version.split('.').slice(0,2).join('.'))<4?'angle':'value';
      const rotate=angle=>({bones:{root:{rotate:[{time:0,[field]:0},{time:.7,[field]:angle},{time:1.4,[field]:0}]}}});
      const data={skeleton:{spine:version},bones:[{name:'root'}],slots:[{name:'body',bone:'root',attachment:'figure'}],
        skins:[skin('default','ffffffff'),skin('blue','5080ffff')],animations:{IDLE:rotate(4),LAUGH:rotate(-12),HATE:rotate(14)}};
      const files=()=>[new File([JSON.stringify(data)],'test.json'),new File([atlas],'test.atlas'),new File([png],'test.png')];
      const drop=new DataTransfer();for(const f of files())drop.items.add(f);
      const input=document.querySelector('#sp-files');input.files=drop.files;input.dispatchEvent(new Event('change'));
      data.skeleton.spine='9.9.9';let rejected=false;
      try{await MW.Spine.read(files());}catch(e){rejected=e.message.includes('9.9.9');}
      if(!rejected)throw Error('unsupported version accepted');
      data.skeleton.spine='3.7.93';data.skins=Object.fromEntries(data.skins.map(s=>[s.name,s.attachments]));
      const m=await MW.Spine.read(files());m.release();
    }''',os.getenv('MW_SPINE_VERSION','3.8.99'))


def exercise(p, sample):
    base.fresh(p)
    p.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();MWEcho.open({id:'media-Animation',kind:'media',type:'Animation'})}")
    assert '简易精灵立绘' in p.inner_text('.en-actions')
    initial=p.evaluate('[MW.S.doc.media,MW.S.doc.chars]')
    p.click('[data-newmedia=Spine]')
    p.click('.sp-window .modal-foot [data-close]')
    p.wait_for_function("!document.querySelector('.modal-root.open')")
    assert initial==p.evaluate('[MW.S.doc.media,MW.S.doc.chars]')
    p.click('[data-newmedia=Spine]')
    p.set_input_files('#sp-files',{'name':'bad.skel','mimeType':'application/octet-stream','buffer':b'bad'})
    p.wait_for_function("document.querySelector('#sp-status').classList.contains('sp-error')")
    assert p.is_disabled('#sp-save')
    if sample:
        p.set_input_files('#sp-files',[str(f) for f in Path(sample).iterdir() if f.is_file()])
    else:
        fixture(p)
    p.wait_for_selector('#sp-list [data-action=IDLE]')
    assert p.locator('#sp-list button').count()==(9 if sample else 3)
    p.click('#sp-play')
    if not sample:
        pixel="document.querySelector('#sp-preview').getContext('2d').getImageData(Math.floor(document.querySelector('#sp-preview').width/2),540,1,1).data[0]"
        before=p.evaluate(pixel)
        p.select_option('#sp-skin','blue')
        assert p.evaluate(pixel)<before
    p.fill('#sp-name','测试立绘')
    p.check('#sp-batch');p.click('#sp-list [data-action=LAUGH]');p.select_option('#sp-actor','柳在宽')
    p.select_option('#sp-speed','1.5')
    for w,h in [(1100,720),(690,720),(1440,900)]:
        p.set_viewport_size({'width':w,'height':h})
        assert p.evaluate("()=>{const b=document.querySelector('.sp-window').getBoundingClientRect();return b.left>=-1&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1}")
    p.click('#sp-save');p.wait_for_selector('[data-sp-edit]');base.idle(p)
    p.wait_for_function("document.querySelector('[data-sp-path]')?.height>150")
    path="MW.S.doc.portraits['柳在宽']['待机']"
    original=p.evaluate(path)
    assert p.evaluate('MW.S.ui.dirty || MW.S.ui.lastSaved > 0'), '保存后应有未保存改动或已自动保存的记录'
    p.click('[data-sp-edit]');p.click('#sp-list [data-action=HATE]');p.click('#sp-save')
    p.wait_for_function("!document.querySelector('.modal-root.open')");base.idle(p)
    assert p.evaluate(path)!=original
    p.evaluate('MW.undo()');base.idle(p);assert p.evaluate(path)==original
    p.evaluate(r'''async()=>{const d=MW.S.doc;d.rgl='<background>:white\n[柳在宽.待机]:第一句话\n[柳在宽.待机]:第二句话\n[柳在宽.大笑]:第三句话\n[崔允]:另外一句\n[柳在宽.待机]:第四句话';
      await MW.compileNow();await MW.api.save('SpineTest',d);await MW.replaceProject(()=>MW.api.load('SpineTest'));await MW.compileNow();}''')
    base.idle(p)
    print(p.evaluate('''async()=>{
      const {tl,doc}=MW.S,api=MW.Spine,actor='柳在宽',a=doc.portraits[actor]['待机'],b=doc.portraits[actor]['大笑'];
      const check=(x,s)=>{if(!x)throw Error(s)};
      const segs=tl.segments.filter(s=>s.scene.sprites.some(sp=>sp.name===actor));
      check(segs.length===4&&segs.every((s,i)=>s.scene.sprites[0].portrait===[a,a,b,a][i]),'compiled portraits');
      const [first,next,change,back]=segs.map(s=>s.start),clock=(path,t)=>api.clock(tl,actor,path,t);
      check(clock(a,next).seconds===(next-first)/tl.fps&&!clock(a,next).blend,'line reset');
      check(clock(b,change).blend.alpha===0&&clock(b,change+1).blend.alpha>0,'mix');
      check(clock(a,back).seconds===(back-first)/tl.fps,'cutaway');
      const [x,y]=[api.entry(a),api.entry(b)];await Promise.all([x.loading,y.loading]);
      check(x.model.data===y.model.data&&x.model.rig!==y.model.rig,'shared atlas, isolated poses');
      check(x.options.action==='IDLE'&&y.options.action==='LAUGH'&&x.options.speed===1.5,'round trip');
      const bytes=new Uint8Array(await (await fetch(MW.assetURL(a))).arrayBuffer());bytes[bytes.length-20]^=1;
      let rejected=false;try{await api.unpack(new Blob([bytes]));}catch(e){rejected=e.message.includes('校验');}check(rejected,'CRC');
      const cv=document.createElement('canvas');cv.width=960;cv.height=540;
      const pose=(path,t)=>{const rec=api.entry(path);api.frame(path,t,actor);return rec.model.rig.bones.flatMap(b=>{const k=rec.model.adapter.bonePose(b);return [k.worldX,k.worldY,k.a,k.b,k.c,k.d]}).join()};
      check(pose(a,change)===pose(b,change),'first mix frame');pose(b,change+1);
      const prev=pose(a,next+3);check(prev!==pose(a,first+3),'same start pose');pose(b,change+8);pose(a,back+5);check(prev===pose(a,next+3),'seek mismatch');
      const draw=(path,t)=>{const g=cv.getContext('2d');g.clearRect(0,0,960,540);g.drawImage(api.frame(path,t,actor),0,0,960,540);return g.getImageData(0,0,960,540).data};
      const ref=draw(a,next+3),other=draw(b,change+8),again=draw(a,next+3);
      check(ref.some((n,i)=>Math.abs(n-other[i])>32)&&ref.some((n,i)=>i%4===3&&n===255),'blank/unchanged');
      const mae=ref.reduce((v,n,i)=>v+Math.abs(n-again[i]),0)/ref.length;check(mae<.02,'pixel drift');
      const result=[];for(const t of [next+3,change+8,back+5]){MW.Stage.proof(cv,doc,tl,t,false,{});result.push([t,cv.getContext('2d').getImageData(320,50,320,300).data.reduce((v,n)=>v+n,0)])}
      const scene=MW.SceneEngine,stage=document.createElement('canvas');stage.width=1920;stage.height=1080;
      const image=MW.Stage.compositeTools.getImage(a);await image.img.decode();await new Promise(r=>requestAnimationFrame(r));
      const layer={id:1,name:'actor',type:'角色',a:0,b:100,p:{},fx:'',src:a,keys:[scene.numKey(0)],flipKeys:[],blend:'正常'};
      const sceneDoc={layers:[layer],n:100,fps:30};
      const shot=t=>{const g=stage.getContext('2d');scene.render(g,sceneDoc,t,false);return g.getImageData(640,80,640,900).data};
      const f1=shot(4),f2=shot(14);check(f1.some((n,i)=>Math.abs(n-f2[i])>32),'static composer');
      window.spineProof=result;return {version:x.model.version,poses:segs.length,mae,result};
    }'''))
    snapshot=p.evaluate('({doc:MW.S.doc,tl:MW.S.tl,summary:MW.S.summary,expected:window.spineProof})')
    # The editor server normally serves index.html for this route. The dedicated
    # encoder serves movie.html instead. Leave its job hash empty and drive movieFrame directly.
    p.route('**/movie.html',lambda route:route.fulfill(path=base.FRONT/'movie.html',content_type='text/html; charset=utf-8'))
    p.goto(p.evaluate("location.origin+'/movie.html'"),wait_until='networkidle')
    print('movie',p.evaluate('''async({doc,tl,summary,expected})=>{
      await MW.Rules.init();Object.assign(MW.S,{doc,tl,summary});MW.Stage.init();
      const cv=document.createElement('canvas');cv.width=960;cv.height=540;const diff=[];
      for(const [t,v] of expected){await MW.Stage.movieFrame(cv,t);const sum=cv.getContext('2d').getImageData(320,50,320,300).data.reduce((a,b)=>a+b,0);diff.push(Math.abs(v-sum)/384000);}
      if(diff.some(x=>x>.1))throw Error('offline mismatch '+diff);return diff;
    }''',snapshot))


def main():
    with tempfile.TemporaryDirectory(dir=base.TMP) as projects, sync_playwright() as pw:
        proc,url=base.start_server(projects)
        try:
            browser=pw.chromium.launch(channel=os.getenv('MW_SPINE_BROWSER','msedge') or None,headless=True,
                                       args=['--disable-background-networking','--disable-sync','--enable-unsafe-swiftshader'])
            page=browser.new_page(viewport={'width':1440,'height':900});errors=[]
            page.set_default_timeout(15000);page.on('pageerror',lambda e:errors.append(e.stack))
            page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
            page.goto(url,wait_until='networkidle');exercise(page,os.getenv('MW_SPINE_SAMPLE'))
            assert not errors,errors
            browser.close();print('PASS Spine')
        finally:
            proc.terminate();proc.wait(timeout=8)


if __name__=='__main__':
    main()
