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

    # Legacy 2.1 / 3.4 / 3.5 / 3.6 / 3.7 / 3.8.75 JSON, 3.4/3.5/3.6 binary SKEL, 4.x atlas, fuzzy texture, .txt atlas & PMA.
    legacy=p.evaluate(r'''async()=>{
      const api=MW.Spine,assert=(v,msg)=>{if(!v)throw Error(msg)};
      const cv=document.createElement('canvas');cv.width=64;cv.height=96;const g=cv.getContext('2d');
      g.fillStyle='rgba(255,128,64,0.5)';g.fillRect(4,4,56,88);
      const png=await new Promise(r=>cv.toBlob(r,'image/png'));
      const webp=await new Promise(r=>cv.toBlob(r,'image/webp'));
      const checksum=m=>{const c=api.paint(m,m.initial,.2),o=document.createElement('canvas');o.width=c.width;o.height=c.height;const og=o.getContext('2d');og.drawImage(c,0,0);return og.getImageData(0,0,o.width,o.height).data.reduce((n,x)=>n+x,0)};
      const atlas3x=`tex/body.png\nsize: 64,96\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nfigure\n  rotate: false\n  xy: 0,0\n  size: 64,96\n  orig: 64,96\n  offset: 0,0\n  index: -1`;
      const atlas4x=`tex/body.png\nsize: 64,96\npma: true\nscale: 1\nfilter: Linear,Linear\nfigure\n  bounds: 0,0,64,96\n  offsets: 0,0,64,96\n  rotate: 0`;

      // 1) Spine 2.1 JSON (missing skeleton.spine, flipX, inheritRotation/Scale, skinnedmesh, ffd, curve array)
      const json21={
        bones:[{name:'root',flipX:true},{name:'arm',parent:'root',inheritRotation:false,inheritScale:false}],
        slots:[{name:'body',bone:'arm',attachment:'fig'}],
        skins:{default:{body:{fig:{type:'skinnedmesh',path:'figure',uvs:[0,0,1,0,1,1,0,1],triangles:[0,1,2,2,3,0],vertices:[1,0,0,0,1,1,0,64,0,1,1,0,64,96,1,1,0,0,96,1],hull:4}}}},
        animations:{idle:{bones:{root:{rotate:[{time:0,angle:0,curve:[0.25,0,0.75,1]},{time:1,angle:15}]},arm:{flipX:[{time:0,x:false},{time:0.5,x:true}]}}}}
      };
      const m21=await api.read([new File([JSON.stringify(json21)],'old21.json'),new File([atlas3x],'old21.atlas'),new File([png],'tex/body.png')]);
      assert(m21.version.startsWith('2.1')&&m21.converted&&checksum(m21)>0,'2.1 JSON failed');m21.release();

      // 2) Spine 3.6 JSON (2-part version string, curve array, paths->path, draworder lowercase, object skins)
      const json36={
        skeleton:{spine:'3.6'},
        bones:[{name:'root'}],
        slots:[{name:'body',bone:'root',attachment:'figure'}],
        skins:{default:{body:{figure:{width:64,height:96}}}},
        animations:{walk:{bones:{root:{rotate:[{time:0,angle:0,curve:[0.2,0,0.8,1]},{time:1,angle:20}]}},draworder:[{time:0}]}}
      };
      const m36j=await api.read([new File([JSON.stringify(json36)],'a36.json'),new File([atlas4x],'a36.txt'),new File([webp],'tex/body.webp')],{pma:'pma'});
      assert(m36j.version==='3.6.0'&&m36j.converted&&m36j.pmaMode==='pma'&&checksum(m36j)>0,'3.6 JSON + 4x atlas + .txt + webp fuzzy + pma failed');
      const packed=await api.pack(m36j,{...m36j.initial,pma:'straight'});const round=await api.unpack(packed);
      assert(round.options.pma==='straight','pma roundtrip failed');
      m36j.release();

      // 3) Spine 3.8.75 JSON compatibility
      const json3875={skeleton:{spine:'3.8.75'},bones:[{name:'root'}],slots:[{name:'body',bone:'root',attachment:'figure'}],skins:[{name:'default',attachments:{body:{figure:{width:64,height:96}}}}],animations:{idle:{bones:{root:{rotate:[{time:0,angle:0},{time:1,angle:12}]}}}}};
      const m3875=await api.read([new File([JSON.stringify(json3875)],'a3875.json'),new File([atlas3x],'a3875.atlas'),new File([png],'tex/body.png')]);
      assert(m3875.version==='3.8.75'&&m3875.converted&&checksum(m3875)>0,'3.8.75 JSON failed');m3875.release();

      // 4) Spine 3.4 / 3.5 / 3.6 binary (.skel) byte-accurate decoder tests
      const makeWriter=()=>{
        const out=[];
        const enc=new TextEncoder();
        const w={
          byte(v){out.push(v&255);},
          bool(v){out.push(v?1:0);},
          int(v,opt=true){if(!opt)v=((v<<1)^(v>>31))>>>0;else v=v>>>0;do{let b=v&0x7f;v>>>=7;if(v)b|=0x80;out.push(b);}while(v);},
          i32(v){const b=new Uint8Array(4);new DataView(b.buffer).setInt32(0,v,false);out.push(...b);},
          u32(v){const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,v>>>0,false);out.push(...b);},
          f32(v){const b=new Uint8Array(4);new DataView(b.buffer).setFloat32(0,v,false);out.push(...b);},
          str(s){if(s==null){w.int(0);return;}if(s===''){w.int(1);return;}const u=enc.encode(s);w.int(u.length+1);out.push(...u);},
          bytes(){return new Uint8Array(out);}
        };
        return w;
      };
      const buildSkel=(ver)=>{
        const maj=Number(ver.split('.')[0]),min=Number(ver.split('.')[1]);
        const is35=min>=5,is36=min>=6;
        const w=makeWriter();
        w.str('hash1234');w.str(ver);
        w.f32(64);w.f32(96);
        w.bool(true); // nonessential
        if(is35)w.f32(30);
        w.str('./images/');
        // Bones: 1 bone 'root'
        w.int(1);w.str('root');w.f32(0);w.f32(0);w.f32(0);w.f32(1);w.f32(1);w.f32(0);w.f32(0);w.f32(0);
        if(is35)w.int(0);else{w.bool(true);w.bool(true);}
        w.u32(0x9b9b9bff); // nonessential bone color
        // Slots: 1 slot '躯干'
        w.int(1);w.str('躯干');w.int(0);w.u32(0xffffffff);
        if(is36)w.i32(-1); // no darkColor
        w.str('figure');w.int(0); // normal blend
        w.int(0);w.int(0);w.int(0); // ik/transform/path constraints
        // Default skin with 1 region attachment (+ point attachment in 3.6)
        w.int(1);w.int(0);w.int(is36?2:1);
        w.str('figure');w.str(null);w.byte(0); // region
        w.str(null);w.f32(0);w.f32(0);w.f32(0);w.f32(1);w.f32(1);w.f32(64);w.f32(96);w.u32(0xffffffff);
        if(is36){w.str('pt');w.str(null);w.byte(5);w.f32(0);w.f32(10);w.f32(20);w.u32(0x00ff00ff);}
        w.int(0); // extra skins
        w.int(1);w.str('step');w.int(-3,false);w.f32(0.5);w.str('ok'); // events
        // Animations: 1 anim 'idle'
        w.int(1);w.str('idle');
        w.int(1);w.int(0);w.int(is36?2:1); // slot timelines
        w.byte(1);w.int(2); // SLOT_COLOR
        w.f32(0);w.u32(0xffffffff);w.byte(2);w.f32(0.25);w.f32(0);w.f32(0.75);w.f32(1);
        w.f32(1);w.u32(0xffcc88ff);
        if(is36){w.byte(2);w.int(1);w.f32(0);w.u32(0xffffffff);w.u32(0x112233);} // SLOT_TWO_COLOR
        w.int(1);w.int(0);w.int(1); // bone timelines
        w.byte(0);w.int(2);w.f32(0);w.f32(0);w.byte(1);w.f32(1);w.f32(25); // rotate stepped
        w.int(0);w.int(0);w.int(0);w.int(0); // ik/tc/pc/deform
        w.int(1);w.f32(0);w.int(0); // drawOrder
        w.int(1);w.f32(0.5);w.int(0);w.int(7,false);w.f32(1.25);w.bool(true);w.str('go'); // event
        return w.bytes();
      };
      const skelVersions=['3.4.02','3.5.51','3.6.53'];
      const skelResults=[];
      for(const ver of skelVersions){
        const bytes=buildSkel(ver);
        const m=await api.read([new File([bytes],'legacy.skel'),new File([atlas3x],'legacy.atlas'),new File([png],'tex/body.png')]);
        assert(m.version===ver&&m.converted&&checksum(m)>0,`skel ${ver} failed`);
        const noLoop={...m.initial,loop:false};
        api.sample(m,noLoop,0.5);const rMid=m.rig.bones[0].rotation;
        api.sample(m,noLoop,1.0);const r1=m.rig.bones[0].rotation;
        assert(rMid===0&&r1===25,`skel ${ver} stepped rotate mismatch ${rMid}/${r1}`);
        skelResults.push({ver,bones:m.data.bones.length,slots:m.data.slots.length,events:m.data.events.length});
        m.release();
      }
      // 5) Unsupported future version still rejected
      let rejected=false;
      try{await api.read([new File([JSON.stringify({skeleton:{spine:'9.9.9'},bones:[{name:'root'}],slots:[],skins:[{name:'default',attachments:{}}]})],'f.json'),new File([atlas3x],'f.atlas'),new File([png],'tex/body.png')]);}
      catch(e){rejected=e.message.includes('9.9.9');}
      assert(rejected,'9.9.9 should be rejected');
      return {ok:true,skelResults};
    }''')
    print('legacy',json.dumps(legacy,ensure_ascii=False),flush=True)

    # Verify PMA selector inside SpineStudio UI
    p.evaluate("()=>MW.SpineStudio.open({characters:[],commit:()=>''})")
    p.evaluate("()=>{const d=new DataTransfer();for(const f of compatSource('3.8.99','P/'))d.items.add(f);const i=document.querySelector('#sp-files');i.files=d.files;i.dispatchEvent(new Event('change'))}")
    p.wait_for_selector('#sp-editor:not([hidden])')
    assert p.locator('#sp-pma').is_visible()
    p.select_option('#sp-pma','pma')
    p.wait_for_function("document.querySelector('#sp-pma').value==='pma'&&document.querySelector('#sp-save').disabled===false")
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
