"""Offline Spine runtime matrix, named attachments, skin composition and isolated loaders.
Set MW_SPINE_FIXTURES to a local folder with 3.8/4.0/4.1/4.2/4.3 official samples
for additional JSON and SKEL checks. No downloads are performed by this test.
"""
import json, os, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
import test_round31 as base

FACTORY=r'''async()=>{
  const cv=document.createElement('canvas');cv.width=64;cv.height=96;const g=cv.getContext('2d');
  g.fillStyle='#ff8866';g.fillRect(3,2,50,80);g.fillStyle='#eeee99';g.fillRect(9,12,12,12);
  const png=await new Promise(r=>cv.toBlob(r));
  const slot='表情 (默认)/脸',neutral='脸/正常(01)',smile='脸/笑脸 (02)';
  window.compatSource=(version,folder='A/',physical=false)=>{
    const key=Number(version.split('.').slice(0,2).join('.')),suffix=key<4?'angle':'value';
    const attrs=Object.fromEntries([[slot,Object.fromEntries([[neutral,{path:'figure',width:64,height:96}],[smile,{path:'figure',color:'6699ffff',width:64,height:96}]])]]);
    const names=['默认 (白衣)','配件/蓝色'],skins=names.map((name,i)=>({name,attachments:JSON.parse(JSON.stringify(attrs))}));
    skins[1].attachments[slot][neutral].color='6699ffff';
    const anim=angle=>({bones:{root:{rotate:[{time:0,[suffix]:0},{time:.7,[suffix]:angle},{time:1.4,[suffix]:0}],translate:[{time:0,x:0},{time:.7,x:12},{time:1.4,x:0}]}},slots:{[slot]:{attachment:[{time:0,name:neutral},{time:.4,name:smile}]}}});
    const data={skeleton:{spine:version},bones:[{name:'root'}],slots:[{name:slot,bone:'root',attachment:neutral}],skins,animations:{'待机/idle (01)':anim(8),'笑脸/laugh (02)':anim(-18)}};
    if(physical){
      data.bones.push({name:'spring',parent:'root',length:30});data.slots[0].bone='spring';
      const c={name:'spring physics',bone:'spring',rotate:1,x:1,y:1,inertia:.8,strength:30,damping:.8,mass:1,mix:1};
      if(key>=4.3)data.constraints=[{type:'physics',...c}];else data.physics=[c];
    }
    const atlas=`tex/body.png\nsize: 64,96\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nfigure\n  rotate: false\n  xy: 0,0\n  size: 64,96\n  orig: 64,96\n  offset: 0,0\n  index: -1`;
    return [new File([JSON.stringify(data)],folder+'actor.json'),new File([atlas],folder+'actor.atlas'),new File([png],folder+'tex/body.png')];
  };
  window.compatSlot=slot;window.compatNeutral=neutral;window.compatSmile=smile;
}'''


def matrix(p):
    p.evaluate(FACTORY)
    rows=p.evaluate(r'''async()=>{
      const api=MW.Spine,assert=(v,msg)=>{if(!v)throw Error(msg)},rows=[];window.compatModels=[];
      const checksum=m=>{const c=api.paint(m,m.initial,.2),cv=document.createElement('canvas');cv.width=c.width;cv.height=c.height;const g=cv.getContext('2d');g.drawImage(c,0,0);return g.getImageData(0,0,cv.width,cv.height).data.reduce((n,x)=>n+x,0)};
      for(const version of ['3.7.93','3.8.99','4.0.31','4.1.17','4.2.22','4.3.75-beta']){
        const model=await api.read(compatSource(version));compatModels.push(model);
        const opts={...model.initial};const initial=checksum(model);
        assert(api.layers(model,opts)[0].attachments.includes(compatSmile),'attachment list '+version);
        api.sample(model,opts,.2);const a=model.adapter;
        const pose=()=>model.rig.bones.map(b=>{const p=a.bonePose(b);return [p.worldX,p.worldY,p.a,p.b,p.c,p.d]}).flat().join();
        const one=pose();api.sample(model,opts,1);assert(pose()!==one,version+' static');api.sample(model,opts,.2);assert(pose()===one,version+' seek');
        opts.attachments={[compatSlot]:null};api.paint(model,opts,.2);assert(a.slotAttachment(model.rig.findSlot(compatSlot))===null,'hide');
        opts.attachments={[compatSlot]:compatNeutral};api.paint(model,opts,.9);assert(a.slotAttachment(model.rig.findSlot(compatSlot)).name===compatNeutral,'attachment override');
        opts.skins=['默认 (白衣)','配件/蓝色'];api.paint(model,opts,.2);assert(model.rig.skin.name==='mw-combined','combined skin');
        const packed=await api.pack(model,opts),round=await api.unpack(packed);assert(round.view.w===model.view.w&&round.options.attachments[compatSlot]===compatNeutral&&round.options.skins.length===2,'pack');
        const restored=await api.read(round.files);api.paint(restored,round.options,.2);restored.release();
        assert(checksum(model)>0,'blank after versions mixed');rows.push({version,bones:model.data.bones.length,slots:model.data.slots.length,alpha:initial});
      }
      compatModels.forEach((m,i)=>assert(Math.abs(checksum(m)-rows[i].alpha)<500,'context polluted '+m.version));
      for(const version of ['3.8.99','4.2.22','4.3.75-beta']){
        const files=compatSource(version),data=JSON.parse(await files[0].text());delete data.slots[0].attachment;delete data.animations;
        files[0]=new File([JSON.stringify(data)],files[0].name);
        const only=await api.read(files);assert(only.initial.attachments[compatSlot]&&checksum(only)>0,'setup-free layers '+version);only.release();
      }
      const sources=[...compatSource('4.2.22','A/'),...compatSource('4.3.75-beta','B/'),new File(['{}'],'editor-config.json')];
      const scan=await api.inspect(sources);assert(scan.candidates.length===2,'scan extras');
      let rejected=false;try{await api.read(sources);}catch(e){rejected=e.message.includes('多套');}assert(rejected,'ambiguous files');
      const m=await api.read(sources,{skeleton:'B/actor.json'});assert(m.version.startsWith('4.3.'),'wrong source');m.release();
      const pair=compatSource('4.2.22');pair[1]=new File([pair[1]],'A/abc.atlas');pair.push(new File(['bad'],'A/xyz.atlas'));
      rejected=false;try{await api.read(pair);}catch(e){rejected=e.message.includes('多份图集');}assert(rejected,'ambiguous atlas');
      const paired=await api.read(pair,{atlas:'A/abc.atlas'});assert(checksum(paired)>0,'manual atlas');paired.release();
      const header=new Uint8Array(16);header[0]=123;header[8]=7;header.set(new TextEncoder().encode('4.2.22'),9);
      const formats=await api.inspect([new File([header],'A/actor.skel'),compatSource('4.2.22')[0]]);
      assert(formats.candidates.map(c=>c.format).join()==='SKEL,JSON','same-stem alternatives');
      const wrong=new Uint8Array(96);wrong.set(new TextEncoder().encode('fake4.2.22'),20);
      rejected=false;try{MW.SpineRuntimes.detect(wrong);}catch{rejected=true;}assert(rejected,'version sniffing payload');
      for(const v of ['4.2.22','4.3.75-beta']){
        const m=await api.read(compatSource(v,'P/',true)),opts={...m.initial};
        assert(m.adapter.physics(m.rig).length===1,'no physics');
        const physical=t=>{api.sample(m,opts,t);return m.rig.bones.map(b=>{const q=m.adapter.bonePose(b);return [q.worldX,q.worldY,q.a,q.b,q.c,q.d]}).flat().join()};
        const p1=physical(.65);assert(m.adapter.physics(m.rig).some(c=>['xOffset','yOffset','rotateOffset'].some(k=>Math.abs(c[k]||0)>.00001)),'physics disabled '+v);physical(4);assert(physical(.65)===p1,'physics backwards '+v);
        const p2=physical(3.2);physical(.1);assert(physical(3.2)===p2,'physics checkpoint '+v);
        m.release();
      }
      return rows;
    }''')
    print(json.dumps(rows,ensure_ascii=False),flush=True)
    results=rows
    # Folder selection is explicit. Slot names never become selectors or executable markup.
    p.evaluate("()=>MW.SpineStudio.open({characters:[],commit:()=>''})")
    p.evaluate("()=>{const d=new DataTransfer();for(const f of [...compatSource('4.2.22','A/'),...compatSource('4.3.75-beta','B/')])d.items.add(f);const i=document.querySelector('#sp-files');i.files=d.files;i.dispatchEvent(new Event('change'))}")
    p.wait_for_selector('#sp-source-choice:not([hidden])');p.select_option('#sp-source-set','B/actor.json')
    assert p.input_value('#sp-atlas-set')=='B/actor.atlas'
    p.click('#sp-source-use')
    p.wait_for_selector('#sp-editor:not([hidden])');p.click('#sp-play');p.click('#sp-advanced summary');p.fill('#sp-layer-search','(默认)')
    assert p.locator('#sp-layers select').count()==1
    p.fill('#sp-layer-search','笑脸 (02)');assert p.locator('#sp-layers select').count()==1
    p.select_option('#sp-layers select','a1');assert p.is_enabled('#sp-save')
    p.select_option('#sp-layers select','hide');p.click('#sp-layer-reset');assert p.locator('#sp-layers select').input_value()=='auto'
    p.check('#sp-skins input');assert p.is_checked('#sp-skins input')
    p.locator('#sp-layers select').scroll_into_view_if_needed()
    p.locator('.sp-window').screenshot(path=base.REPORT/'spine-compat-window.png')
    p.click('.sp-window .modal-close');p.wait_for_function("!document.querySelector('.modal-root.open')")

    return results


def official(p,folder):
    if not folder:return
    p.evaluate("()=>{const i=document.createElement('input');i.type='file';i.multiple=true;i.id='officialFiles';document.body.append(i)}")
    results=[]
    for minor in ['3.8','4.0','4.1','4.2','4.3']:
        for ext in ['json','skel']:
            d=Path(folder)/minor
            p.set_input_files('#officialFiles',[str(d/('spineboy-pro.'+ext)),str(d/'spineboy.atlas'),str(d/'spineboy.png')])
            row=p.evaluate('''async()=>{const m=await MW.Spine.read([...officialFiles.files]),cv=document.createElement('canvas');
              const pose=t=>{const c=MW.Spine.paint(m,m.initial,t);cv.width=c.width;cv.height=c.height;const g=cv.getContext('2d');g.drawImage(c,0,0);return g.getImageData(0,0,cv.width,cv.height).data.reduce((n,v,i)=>n+(i%4===3?v:0),0)};
              const values=[pose(0),pose(.5),pose(1.2),pose(.5)];if(!values[0]||values[1]!==values[3]||values[0]===values[1])throw Error('official frame mismatch '+m.version);
              const result={version:m.version,animations:m.data.animations.length,values};m.release();return result;}''')
            row['format']=ext;results.append(row)
    print('official',json.dumps(results),flush=True)
    return results


def main():
    import hashlib
    manifest=json.loads((base.ROOT/'frontend/js/vendor/spine-runtimes.json').read_text(encoding='utf-8'))
    for entry in [manifest['legacy'],*manifest['runtimes']]:
        assert hashlib.sha256((base.ROOT/entry['file']).read_bytes()).hexdigest()==entry['sha256'],entry['file']
    base.REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=base.TMP) as projects,sync_playwright() as pw:
        proc,url=base.start_server(projects)
        try:
            b=pw.chromium.launch(channel=os.getenv('MW_SPINE_BROWSER','msedge') or None,headless=True,args=['--disable-background-networking','--disable-sync'])
            p=b.new_page(viewport={'width':1440,'height':900});p.set_default_timeout(30000);errors=[]
            p.on('pageerror',lambda e:errors.append(e.stack));p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
            p.goto(url,wait_until='networkidle');base.fresh(p);synthetic=matrix(p);rows=official(p,os.getenv('MW_SPINE_FIXTURES'))
            assert not errors,errors
            (base.REPORT/'spine-compat.json').write_text(json.dumps({'pass':True,'synthetic':synthetic,'official':rows},indent=2),encoding='utf-8')
            b.close();print('PASS Spine compatibility')
        finally:proc.terminate();proc.wait(timeout=8)


if __name__=='__main__':main()
