"""Browser regression for independent edits, explicit compose updates and dialogue staging."""
import tempfile
from playwright.sync_api import sync_playwright
from test_round31 import TMP, REPORT, start_server, idle, fresh


def sources(p):
    fresh(p)
    result=p.evaluate(r'''async()=>{
      const W=MW.EditWorkspace,S=MW.S,original=S.doc.rgl,desc=S.doc.meta.describe;
      await MW.insertLine(2,'[柳在宽]:剧本修改');const script=S.doc.rgl,ref=MW.lineRef(2);
      await W.switchTo('timeline');const independent=MW.lineRef(2)!==ref;
      await MW.insertLine(2,'[崔允]:编排修改');const timeline=S.doc.rgl;
      S.doc.overrides.lines['2']={duration:87};
      await W.switchTo('script');const ok=S.doc.rgl===script&&!S.doc.overrides.lines['2']&&MW.lineRef(2)===ref;
      MW.undo();const undone=S.doc.rgl===original&&W.active==='script';MW.redo();
      await W.switchTo('timeline');const intact=S.doc.rgl===timeline&&S.doc.overrides.lines['2']?.duration===87;
      MW.undo();const undo2=S.doc.rgl===script&&W.active==='timeline';MW.redo();await MW.compileNow();
      S.time=12;S.selection.line=2;await MW.saveProject(false,'独立测试');
      await MW.replaceProject(()=>MW.api.load('独立测试'));
      const reopened=[S.doc.rgl===timeline,S.doc.meta.describe===desc,W.active==='timeline',S.time===12,S.selection.line===2];
      await W.switchTo('script');return [ok,independent,undone,intact,undo2,...reopened,S.doc.rgl===script];
    }''')
    assert all(result),result
    print('PASS 双来源行标识、独立撤销重做、保存及重开',flush=True)


def recipes(p):
    fresh(p)
    result=p.evaluate(r'''async()=>{
      const E=MW.SceneEngine,R=MW.ShowRecipes,S=MW.S;
      const docs=R.list.map(r=>R.build(r,30,2));
      const r=await MW.api.compile({...S.doc,rgl:docs.map(d=>E.encode(d)).join('\n')});
      const d=docs[0],next=R.stack(d,R.find('hit'),{at:d.n});
      const keys=x=>JSON.stringify(x.layers.slice(0,d.layers.length).map(l=>l.keys));
      return [r.diagnostics.errors,docs.length,r.timeline.segments.length,keys(d)===keys(next),next.layers[0].b===next.n,new Set(next.layers.map(l=>l.id)).size===next.layers.length,next.layers.find(l=>l.fx==='act.hit').target===2];
    }''')
    assert not result[0] and result[1]==6 and result[2]>=6 and all(result[3:]),result
    p.evaluate('()=>MW.ShowHub.open("templates",2)');p.locator('[data-recipe="hit"]').click();p.wait_for_timeout(350)
    p.screenshot(path=str(REPORT/'round34-templates.png'))
    p.locator('#sh-insert').click();idle(p)
    result=p.evaluate('''async()=>{
      const S=MW.S,C=MW.Composer,E=MW.SceneEngine,R=MW.ShowRecipes,before=S.doc.rgl;
      await C.edit(3,0);const n=C.doc.layers.length;C.stackRecipe(R.find('cold'),true);
      const changed=C.doc.layers.length>n&&S.doc.rgl===before;C.undo();const undo=C.doc.layers.length===n;
      C.redo();const stacked=E.encode(C.doc);await MW.setMode('pro');const left=S.doc.rgl===before;
      await MW.saveProject(false,'草稿测试');await MW.replaceProject(()=>MW.api.load('草稿测试'));
      await MW.setMode('stage');await C.enter();const restored=E.encode(C.doc)===stacked;
      await C.run('update');if(C.pending)await C.pending;
      const applied=S.doc.rgl!==before&&MW.lines().length===4;
      await MW.setMode('pro');return [changed,undo,left,restored,applied];
    }''')
    assert all(result),result
    print('PASS 六套模板编译、追加、撤销、草稿重开和手动应用',flush=True)


def dialogue(p):
    p.evaluate('''async()=>{await MW.replaceProject(()=>MW.api.sample());MW.S.doc.rgl='<background>:white';await MW.compileNow();await MW.ShowHub.open('dialogue',1);}''')
    p.locator('[data-sh-line="1"]').fill('现在轮到我了');p.locator('[data-sh-up="1"]').click()
    p.locator('[data-sh-speak="1"]').click();p.wait_for_timeout(400);p.screenshot(path=str(REPORT/'round34-dialogue.png'))
    p.locator('#sh-insert').click();idle(p)
    result=p.evaluate('''()=>[MW.S.diags.errors,MW.lines().slice(0,6),MW.S.tl.segments.filter(s=>s.dialogue).map(s=>[s.dialogue.speakers[0].name,s.scene.sprites.map(p=>[p.name,p.interactive?.role])])]''')
    assert not result[0] and '现在轮到我了' in result[1][3] and len(result[2])>=2,result
    assert all(any(name==speaker and role=='active' for name,role in sprites) for speaker,sprites in result[2] if speaker!='老管家'),result
    assert all(role!='active' for _,role in result[2][-1][1]),result
    host=p.evaluate("""async()=>{const names=['柳在宽','崔允'];const rows=MW.ShowHub.dialogueLines({names,mode:'host',host:names[1],speakers:[...names,names[0]]});
      const r=await MW.api.compile({...MW.S.doc,rgl:rows.join('\\n')});return [r.diagnostics.errors,r.timeline.segments.filter(s=>s.dialogue).map(s=>s.scene.sprites.find(p=>p.name===names[1])?.x)]}""")
    assert not host[0] and len(host[1])==3 and host[1][0]!=None and len(set(host[1]))==1,host
    print('PASS 多人台词排序、发言和实际席位',flush=True)


def library_and_conflict(p):
    fresh(p)
    info=p.evaluate("""async()=>{
      const W=MW.EditWorkspace,S=MW.S,R=MW.ShowRecipes,E=MW.SceneEngine,C=MW.Composer;
      const base=R.build(R.list[1],30,2),script=S.doc.rgl;
      const templates=R.library((await MW.api.perfCatalog()).items||[]);
      const bad=[];
      for(const t of templates){try{const d=R.build(t,30,2),joined=R.stack(base,t,{at:base.n,preview:d});
        if(joined.layers.length!==d.layers.length+base.layers.length||joined.layers.at(-1).a<base.n)bad.push(t.name);
      }catch(e){bad.push([t.name,e.message]);}}
      const saved=R.library([{line:E.encode(base),name:'自存模板',kind:'template'}])[0];
      const joined=R.stack(base,saved,{at:base.n}),second=joined.layers.slice(base.layers.length);
      const mapped=second.find(l=>l.fx==='act.hit').target===second.find(l=>l.type==='角色').id;
      await W.switchTo('timeline');await MW.Timeline.trimLine(2,57);
      const duration=MW.stmtOfLine(3)?.frames;await MW.insertLine(3,E.encode(base));await MW.Timeline.trimLine(4,72);
      const cues=S.tl.cues.filter(c=>c.kind==='compose');
      const i=MW.lines().findIndex(l=>l.startsWith('<compose>'))+1;
      await C.edit(i);C.stackRecipe(R.list[2]);const draft=E.encode(C.doc),raw=E.encode(R.build(R.list[3]));
      await MW.mutateScript(a=>{a[i-1]=raw;return a;},'改动原片段',{relocate:n=>n});await C.run('update');
      const protectedRow=MW.getLine(i)===raw,protectedDraft=E.encode(C.doc)===draft;MW.Dialogs.close();
      await MW.setMode('pro');await W.switchTo('script');const same=S.doc.rgl===script;
      await MW.setMode('stage');await C.enter();const different=E.encode(C.doc)!==draft;
      await MW.setMode('pro');await W.switchTo('timeline');await MW.setMode('stage');await C.enter();
      const back=E.encode(C.doc)===draft;await MW.replaceProject(()=>MW.api.sample());await C.enter();
      const sameName=E.encode(C.doc)!==draft;await MW.setMode('pro');
      return [bad,templates.length,mapped,duration===57,cues.length===1&&cues[0].frames===72,protectedRow,protectedDraft,same,different,back,sameName];
    }""")
    assert not info[0] and all(info[1:]),info
    print('PASS 内置模板',info[1],'套、自定义模板重映射、真实裁剪与原行冲突、同名项目隔离',flush=True)


def tab_insertion(p):
    fresh(p,'[柳在宽]:开头\n\n[崔允]:保留结尾')
    p.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript();}")
    p.wait_for_selector('#rglInput:not([readonly])')
    p.evaluate(r"""()=>{const t=document.querySelector('#rglInput'),at=t.value.indexOf('\n')+1;t.focus();t.setSelectionRange(at,at);}""")
    p.keyboard.press('Tab');p.wait_for_selector('#rglPopup:not([hidden])')
    assert p.locator('#rglPopup button').all_text_contents()[:2]==['对话行','停顿']
    p.locator('#rglPopup button').filter(has_text='演出组合模板').first.click()
    p.locator('#sh-insert').click();idle(p)
    assert p.evaluate("()=>MW.lines()[2]?.startsWith('<compose>:')&&MW.lines().at(-1).includes('保留结尾')"),p.evaluate('()=>MW.lines().map(s=>s.slice(0,20))')
    assert p.evaluate(r"""()=>{const t=document.querySelector('#rglInput');return t.value.slice(0,t.selectionStart).split('\n').length===2;}""")
    p.locator('[data-ract=dialogue]').click();p.wait_for_selector('#sh-dialogue:visible');p.keyboard.press('Escape');idle(p)
    assert p.evaluate('()=>MW.lines().length===4')
    print('PASS 剧本中部 Tab 和侧栏取消',flush=True)


def main():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=TMP) as projects,sync_playwright() as pw:
        proc,url=start_server(projects)
        try:
            b=pw.chromium.launch(channel='msedge',headless=True);p=b.new_page(viewport={'width':1300,'height':820})
            errors=[];p.on('pageerror',lambda e:errors.append(str(e)));p.set_default_timeout(15000)
            p.add_init_script("localStorage.setItem('mw.tourDone','1')");p.goto(url+'?mode=pro',wait_until='networkidle');idle(p)
            for test in [sources,recipes,dialogue,library_and_conflict,tab_insertion]:
                test(p)
                assert not errors,errors
            b.close()
        finally:
            proc.kill();proc.wait()


if __name__=='__main__':
    main()
