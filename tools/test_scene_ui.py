"""演出台翻转轨道的真实浏览器回归。使用已有服务程序，绝不覆盖用户工程。"""
import os
import sys
from pathlib import Path
import socket
import subprocess
import tempfile
import time
from urllib.request import urlopen
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend
SERVER = default_server(ROOT)
FRONT = default_frontend(ROOT)
with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
with tempfile.TemporaryDirectory(prefix='scene-ui-', dir=ROOT / '.build-tmp') as projects:
    creation = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
    proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=creation)
    try:
        for _ in range(100):
            try:
                with urlopen(f'http://127.0.0.1:{port}/', timeout=1):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError('测试服务未就绪')
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel='msedge', headless=True)
            page = browser.new_page(viewport={'width': 1600, 'height': 1000})
            page.add_init_script("localStorage.setItem('mw.tourDone','1')")
            page.goto(f'http://127.0.0.1:{port}/?mode=normal', wait_until='networkidle')
            page.wait_for_function('() => !!(window.MW?.S.ready && MW.S.doc && MW.S.tl?.segments?.length)')
            if page.locator('#modalRoot.open').count():
                page.locator('#modalRoot button').last.click()
            identity_result = page.evaluate("""async () => {
              const originalDoc=MW.S.doc, oldSelection=MW.S.selection.line;
              const oldUndo=MW.S.undo.slice(), oldRedo=MW.S.redo.slice();
              try {
                MW.S.doc=structuredClone(originalDoc);
                MW.S.doc.rgl='[小白]:第一句\\n[小白]:第二句';
                MW.S.doc.overrides.lines={};
                const id=MW.lineIdentity(1);
                await MW.setLineFade(1,9);
                const fade=MW.getOv(1).fade;
                await MW.setMode('pro'); await MW.compileNow(); MW.Editor.render();
                const badge=document.querySelector('#scriptList .srow[data-line="1"] .tag[title="\u4ec5\u672c\u53e5\u8bf4\u8bdd\u89d2\u8272\u6de1\u5165"]');
                if(!badge||!badge.textContent.includes('9\u5e27'))throw new Error('\u5267\u672c\u53e5\u5b50\u672a\u663e\u793a\u6de1\u5165\u6807\u8bb0');
                const timelineBadge=[...document.querySelectorAll('#tlLanes .clip[data-cue]')].find(el=>Number(el.dataset.line)===1&&el.textContent.includes('\u53e5\u5b50\u6f14\u51fa'));
                if(!timelineBadge||!timelineBadge.textContent.includes('\u7acb\u7ed8\u6de1\u5165'))throw new Error('\u65f6\u95f4\u8f74\u672a\u663e\u793a\u5c40\u90e8\u6de1\u5165\u533a\u95f4');
                const cue=MW.S.tl.cues.find(c=>c.id==='line.fade');
                if(!cue || cue.line!==1 || cue.start!==0 || cue.frames!==9 || cue.kind!=='alpha' || cue.target!=='小白' || cue.params.lineId!==id) throw new Error('单句淡入没有进入时间轴 cue: '+JSON.stringify(cue));
                MW.applyScript('[小白]:插入句\\n'+MW.S.doc.rgl,n=>n+1);
                const moved=MW.lineByIdentity(id);
                if(!id || fade.frames!==9 || fade.id!==id || moved!==2) throw new Error(JSON.stringify({id,fade,moved}));
                await MW.duplicateLine(2);
                const copied=MW.lineIdentity(3,false);
                if(!copied || copied===id || MW.getOv(3).fade?.frames!==9) throw new Error('复制对白未复制淡入并创建新 ID');
                await MW.setLineFade(3,6);
                if(MW.getOv(3).fade.frames!==6 || MW.lineByIdentity(copied)!==3) throw new Error('复制句淡入没有独立绑定');
                await MW.compileNow();
                const copyCue=MW.S.tl.cues.find(c=>c.id==='line.fade' && c.line===3);
                if(!copyCue || copyCue.frames!==6 || copyCue.params.lineId!==copied) throw new Error('复制句 cue 未独立生成: '+JSON.stringify(copyCue));
                await MW.deleteLine(3);
                if(MW.lineByIdentity(copied)!==0) throw new Error('删除对白后 ID 没有随之清除');
                MW.S.doc.rgl='[KP]:Repeat\\n[KP]:Repeat\\n[KP]:Tail';
                MW.S.doc.overrides.lines={};MW.S.doc.overrides.lineConflicts=[];
                await MW.setLineFade(1,5);await MW.setLineFade(2,8);
                const [firstId,secondId]=[MW.lineIdentity(1),MW.lineIdentity(2)];
                await MW.moveLine(1,1);
                if(MW.lineByIdentity(firstId)!==2||MW.getOv(1).fade.frames!==8)throw Error('重复对白移动错位');
                MW.undo();if(MW.lineByIdentity(firstId)!==1)throw Error('撤销移动失败');
                MW.redo();if(MW.lineByIdentity(secondId)!==1)throw Error('重做移动失败');
                await MW.replaceLine(2,'[KP]:Changed');
                if(MW.lineByIdentity(firstId)!==2||MW.lineIdentityConflicts().length)throw Error('单行改词误触冲突');
                await MW.replaceLine(2,'[KP]:Repeat');
                await MW.applyRgl('[KP]:Repeat\\n[KP]:Tail');
                let conflicts=MW.lineIdentityConflicts();
                if(MW.getOv(1).fade||conflicts.length!==2||conflicts.some(c=>!c.overrideData.fade))throw Error('重复对白覆盖错绑或未暂存');
                const banner=document.querySelector('#lineConflictBanner');
                if(banner.hidden||banner.querySelectorAll('[data-conflict]').length!==2)throw Error('冲突提示未显示');
                banner.querySelector('[data-conflict-action=bind]').click();
                conflicts=MW.lineIdentityConflicts();
                if(conflicts.length!==1||conflicts[0].id!==firstId||MW.getOv(1).id!==secondId||MW.getOv(1).fade?.frames!==8)throw Error('恢复冲突不正确');
                if(MW.resolveLineIdentityConflict(firstId,1))throw Error('覆盖了已有绑定');
                MW.undo();if(MW.lineIdentityConflicts().length!==2)throw Error('撤销恢复失败');
                MW.redo();if(MW.lineIdentityConflicts().length!==1)throw Error('重做恢复失败');
                await MW.compileNow();
                if(MW.S.tl.cues.filter(c=>c.id==='line.fade').length!==1)throw Error('待确认的淡入被渲染');
                return {id,moved,copied,frames:fade.frames,ambiguousConflictCount:2,restoredConflict:true};
              } finally {
                MW.S.doc=originalDoc; MW.S.selection.line=oldSelection;
                MW.S.undo.splice(0,MW.S.undo.length,...oldUndo); MW.S.redo.splice(0,MW.S.redo.length,...oldRedo);
                MW.scheduleCompile(0);
              }
            }""")
            assert identity_result['moved'] == 2 and identity_result['frames'] == 9, identity_result
            avg_result=page.evaluate("""async () => {
              const originalDoc=MW.S.doc, oldSelection=MW.S.selection.line;
              const oldUndo=MW.S.undo.slice(), oldRedo=MW.S.redo.slice();
              try {
                MW.S.doc=structuredClone(originalDoc);
                MW.S.doc.rgl='[摸工坊测试角色]:AVG 淡入测试句';
                MW.S.doc.overrides.lines={};
                await MW.compileNow();
                await MW.setMode('avg'); MW.AVG.enter(); MW.selectLine(1,{seek:false});
                await new Promise(resolve=>setTimeout(resolve,80));
                const input=document.querySelector('#avgInspector [data-avg-fade]');
                if(!input)throw new Error('AVG 检查器没有对白淡入控件 '+document.querySelector('#avgInspector')?.innerHTML);
                input.value='12';input.dispatchEvent(new Event('change',{bubbles:true}));
                if(MW.getOv(1).fade?.frames!==12)throw new Error('AVG 入口没有调用统一淡入 API');
                await MW.compileNow();
                const cue=MW.S.tl.cues.find(c=>c.id==='line.fade'&&c.line===1);
                if(!cue||cue.frames!==12)throw new Error('AVG 淡入未进入 Timeline cue');
                return {line:1,frames:cue.frames};
              } finally {
                MW.S.doc=originalDoc;MW.S.selection.line=oldSelection;
                MW.S.undo.splice(0,MW.S.undo.length,...oldUndo);MW.S.redo.splice(0,MW.S.redo.length,...oldRedo);
                await MW.compileNow();
              }
            }""")
            assert avg_result['frames'] == 12, avg_result
            paste_result=page.evaluate("""async () => {
              const originalDoc=MW.S.doc, oldSelection=MW.S.selection.line;
              const oldUndo=MW.S.undo.slice(), oldRedo=MW.S.redo.slice();
              try {
                MW.S.doc=structuredClone(originalDoc);
                MW.S.doc.rgl='[KP]:\u526a\u8d34\u677f\u6de1\u5165\u7532\\n[KP]:\u526a\u8d34\u677f\u6de1\u5165\u4e59\\n[KP]:\u7c98\u8d34\u951a\u70b9';
                MW.S.doc.overrides.lines={};
                await MW.setLineFade(1,5); await MW.setLineFade(2,8);
                const originalIds=[MW.lineIdentity(1),MW.lineIdentity(2)];
                await MW.compileNow(); await MW.setMode('avg'); MW.AVG.enter();
                const state=MW.AVG.state;
                const cards=[...document.querySelectorAll('#avgBlocks [data-blk]')];
                const selected=cards.filter(el=>[1,2].includes(Number(el.dataset.line)));
                if(selected.length!==2)throw new Error('AVG multi-card selection failed: '+selected.length);
                state.selected=selected.map(el=>el.dataset.blk);
                state.anchor=state.preview.blockId=selected[0].dataset.blk;
                const key=(k)=>MW.AVG.handleKey({ctrlKey:true,key:k,target:document.body,preventDefault(){}});
                key('c'); MW.selectLine(3,{seek:false}); await new Promise(r=>setTimeout(r,40)); key('v');
                await MW.compileNow();
                const lines=MW.S.doc.rgl.split('\\n');
                const copied=[MW.getOv(4),MW.getOv(5)];
                if(lines[3]!=='[KP]:\u526a\u8d34\u677f\u6de1\u5165\u7532'||lines[4]!=='[KP]:\u526a\u8d34\u677f\u6de1\u5165\u4e59')throw new Error('paste order/anchor failed '+JSON.stringify(lines));
                if(copied[0].fade?.frames!==5||copied[1].fade?.frames!==8)throw new Error('paste did not preserve per-line fades '+JSON.stringify(copied));
                if(copied[0].id===originalIds[0]||copied[1].id===originalIds[1]||copied[0].id===copied[1].id)throw new Error('paste reused line identities');
                return {lines:lines.length,frames:copied.map(x=>x.fade.frames),distinctIds:true};
              } finally {
                MW.S.doc=originalDoc;MW.S.selection.line=oldSelection;
                MW.S.undo.splice(0,MW.S.undo.length,...oldUndo);MW.S.redo.splice(0,MW.S.redo.length,...oldRedo);
                await MW.compileNow();
              }
            }""")
            assert paste_result['frames'] == [5, 8] and paste_result['distinctIds'], paste_result
            pro_result=page.evaluate("""async () => {
              const originalDoc=MW.S.doc, oldSelection=MW.S.selection.line;
              const oldUndo=MW.S.undo.slice(), oldRedo=MW.S.redo.slice();
              try {
                MW.S.doc=structuredClone(originalDoc);
                MW.S.doc.rgl='[KP]:专业检查器淡入测试句';
                MW.S.doc.overrides.lines={};
                await MW.compileNow(); await MW.setMode('pro');
                MW.S.ui.inspTab='fx'; MW.selectLine(1,{seek:false});
                await new Promise(resolve=>setTimeout(resolve,40));
                const input=document.querySelector('#inspBody [data-line-fade]');
                if(!input)throw new Error('普通剧本/时间轴检查器没有对白淡入控件');
                input.value='7';input.dispatchEvent(new Event('change',{bubbles:true}));
                if(MW.getOv(1).fade?.frames!==7)throw new Error('普通检查器没有调用统一淡入 API');
                await MW.compileNow();
                const cue=MW.S.tl.cues.find(c=>c.id==='line.fade'&&c.line===1);
                if(!cue||cue.frames!==7)throw new Error('普通检查器淡入未进入 Timeline cue');
                const q=s=>document.querySelector('#inspBody '+s);
                q('[data-act=fade-insert]').click();
                const point=q('[data-opacity-index="1"] [data-opacity=o]');point.value='35';point.dispatchEvent(new Event('change',{bubbles:true}));
                const curve=q('[data-opacity-index="0"] [data-opacity=e]');curve.value='保持';curve.dispatchEvent(new Event('change',{bubbles:true}));
                await MW.compileNow();
                const edited=MW.S.tl.cues.find(c=>c.id==='line.fade'&&c.line===1);
                if(MW.fadeOpacity(edited,2)!==0||MW.fadeOpacity(edited,3)!==0.35||MW.fadeOpacity(edited,7)!==1)throw Error('透明度曲线未进入舞台');
                MW.setLineFade(1,14);
                if(MW.getOv(1).fade.keys[1].t!==6||MW.getOv(1).fade.keys[1].o!==35)throw Error('改时长丢点');
                return {frames:cue.frames};
              } finally {
                MW.S.doc=originalDoc;MW.S.selection.line=oldSelection;
                MW.S.undo.splice(0,MW.S.undo.length,...oldUndo);MW.S.redo.splice(0,MW.S.redo.length,...oldRedo);
                await MW.compileNow();
              }
            }""")
            assert pro_result['frames'] == 7, pro_result
            if page.locator('#modalRoot.open').count():
                page.locator('#modalRoot button').last.click()
            page.evaluate("async () => { await MW.setMode('stage'); await MW.Composer.enter(); MW.Composer.run('page:rack'); }")
            page.locator('#composer [data-cm=rackGo]').click()
            # 翻转已收口为预设效果：右侧卡片不再有零散翻转按钮；旧 flip/flipKeys 数据仍保持兼容渲染。
            assert page.locator('#cmControls [data-cm=flip]').count() == 0
            assert page.locator('#cmControls [data-cm=flipY]').count() == 0
            page.evaluate("()=>MW.Composer.run('flip')")
            page.locator('#cmFrame').fill('10'); page.locator('#cmFrame').dispatch_event('change')
            page.evaluate("()=>MW.Composer.run('flipY')")
            getkeys = lambda: page.evaluate('() => MW.Composer.layer.flipKeys')
            assert getkeys() == [{'t': 0, 'x': True, 'y': None}, {'t': 10, 'x': None, 'y': True}], getkeys()
            page.locator('#composer [data-cm=undo]').first.click()
            assert len(getkeys()) == 1
            page.locator('#composer [data-cm=redo]').first.click()
            assert len(getkeys()) == 2
            marker = page.locator('#composer [data-flip-key="10"]')
            box = marker.bounding_box()
            page.mouse.move(box['x'] + box['width']/2, box['y'] + box['height']/2)
            page.mouse.down()
            page.mouse.move(box['x'] + box['width']/2 + 80, box['y'] + box['height']/2, steps=5)
            page.mouse.up()
            moved = getkeys()[-1]['t']
            assert moved > 10, getkeys()
            page.locator('#composer [data-cm=undo]').first.click()
            assert getkeys()[-1]['t'] == 10
            page.locator('#cmFrame').fill('10'); page.locator('#cmFrame').dispatch_event('change')
            page.evaluate("()=>MW.Composer.run('delFlip')")
            assert len(getkeys()) == 1
            page.locator('#composer [data-cm=undo]').first.click()
            assert len(getkeys()) == 2
            page.locator('#cmFrame').fill('20'); page.locator('#cmFrame').dispatch_event('change')
            assert page.locator('#cmControls [data-cm=fadeIn]').count() == 0, '右侧卡片不再重复关键帧快捷按钮'
            page.evaluate("()=>MW.Composer.run('fadeIn')")
            fade = page.evaluate('() => ({start:MW.SceneEngine.pose(MW.Composer.layer,20).o, end:MW.SceneEngine.pose(MW.Composer.layer,29).o, keys:MW.Composer.layer.keys.map(k=>k.t)})')
            assert fade['start'] == 0 and fade['end'] == 100 and 20 in fade['keys'] and 29 in fade['keys'], fade
            page.locator('#composer [data-cm=undo]').first.click()
            assert page.evaluate('() => MW.SceneEngine.pose(MW.Composer.layer,20).o') == 100
            page.locator('#cmDuration').fill('0.20')
            page.locator('#cmDuration').dispatch_event('change')
            page.locator('[data-resize=tail]').click()
            page.locator('#swTimeSave').click()
            assert page.evaluate('() => MW.Composer.doc.n') == 6
            assert all(k['t'] < 6 for k in getkeys()), getkeys()
            page.locator('#composer [data-cm=undo]').first.click()
            assert page.evaluate('() => MW.Composer.doc.n') == 150
            assert getkeys()[-1]['t'] == 10
            page.locator('#cmDuration').fill('10')
            page.locator('#cmDuration').dispatch_event('change')
            page.locator('[data-resize=pin]').click()
            page.locator('#swTimeSave').click()
            assert page.evaluate('() => MW.Composer.doc.n') == 300
            assert all(0 <= k['t'] < 300 for k in getkeys()), getkeys()
            page.locator('#composer [data-cm=undo]').first.click()
            version = page.evaluate("() => JSON.parse(MW.SceneEngine.encode(MW.Composer.doc).split(',data=')[1]).版本")
            assert version == 2
            # 更新剧本实例，关闭并重新打开，验证 v2 翻转轨道确实序列化到剧本文本。
            page.locator('#composer [data-cm=apply]').click()
            page.wait_for_function("() => MW.Composer.linkedLine > 0")
            stored = page.evaluate("() => MW.lines().find(x=>x.trim().startsWith('<compose>:'))")
            assert stored
            payload = page.evaluate('line => { const data=JSON.parse(line.split(",data=")[1]); return {version:data["\\u7248\\u672c"], keys:data["\\u56fe\\u5c42"].flatMap(x=>x["\\u7ffb\\u8f6c\\u8f68\\u9053"]||[])} }', stored)
            assert payload['version'] == 2 and len(payload['keys']) == 2, payload
            linked_line = page.evaluate('() => MW.Composer.linkedLine')
            page.evaluate('() => MW.Composer.exit()')
            page.evaluate('async line => { await MW.Composer.edit(line); }', linked_line)
            restored = page.evaluate('() => MW.Composer.layer.flipKeys')
            assert len(restored) == 2, restored
            # 实际点击角色效果栈。每个参数在自己的效果层上记录，不修改角色的变换。
            page.set_default_timeout(6000)
            def action(cmd):
                if cmd.startswith('adjust:') or cmd == 'memoryStack':
                    fx_tab = page.locator('#cmControls [data-cm="inspTab:fx"]')
                    if fx_tab.count() and fx_tab.get_attribute('aria-selected') != 'true':
                        fx_tab.click()
                    menu = page.locator('#cmControls .cm-fx-menu')
                    if menu.count() and menu.get_attribute('open') is None:
                        menu.locator('> summary').click()
                    # 第 80 轮起「效果和预设」全部默认折叠：目标在折叠分组内时先点开分组头
                    target_btn = page.locator(f'#composer [data-cm="{cmd}"]').first
                    if target_btn.count() and not target_btn.is_visible():
                        page.evaluate("""(c)=>{
                            const b=document.querySelector(`#cmEffects [data-cm="${c}"]`);
                            const sec=b&&b.closest('.cm-fxp-sec');
                            const tg=sec&&sec.querySelector('[data-fxp-toggle]');
                            if(tg)tg.click();
                        }""", cmd)
                elif cmd in ('wrap', 'ungroup', 'park', 'upload', 'fitVideo', 'fill', 'lutImport') or cmd.startswith('inside:'):
                    props_tab = page.locator('#cmControls [data-cm="inspTab:props"]')
                    if props_tab.count() and props_tab.get_attribute('aria-selected') != 'true':
                        props_tab.click()
                page.locator(f'#composer [data-cm="{cmd}"]').first.click()
            def change(selector,value):
                el=page.locator('#composer '+selector)
                el.fill(str(value));el.press('Tab')
            action('page:rack')
            action('rackAdd:角色')
            actor=page.evaluate('MW.Composer.doc.layers.findLast(l=>l.type==="角色").id')
            page.locator(f'#cmRack .cr-check [data-use="{actor}"]').check()
            action('rackEdit')
            assert page.evaluate('MW.Composer.layer.id')==actor
            change('#cmFrame',0)
            action('adjust:color.hue')
            hue=page.evaluate('MW.Composer.layer.id')
            action(f'propKey:{hue}:k:value')
            change('#cmFrame',8)
            change('[data-param=value]',120)
            action('adjust:color.saturation')
            sat=page.evaluate('MW.Composer.layer.id')
            change('[data-param=value]',220)
            def stack():
                return page.evaluate("""id=>MW.Composer.doc.layers.filter(x=>x.target===id).map(x=>[x.fx,x.hidden,MW.SceneEngine.pose(x,8).v?.value??Number(x.p.value)])""",actor)
            expected=[['color.hue',False,120],['color.saturation',False,220]]
            assert stack()==expected,stack()
            action('eye:'+str(hue))
            assert stack()[0][1] and not stack()[1][1]
            action('eye:'+str(hue))
            action('earlier:'+str(sat))
            assert stack()==expected[::-1],stack()
            action('resetFx:'+str(sat))
            assert stack()[0][2]==100 and stack()[1]==expected[0]
            action('undo');assert stack()==expected[::-1]
            action('dropFx:'+str(hue));assert stack()==expected[1:]
            action('undo');assert stack()==expected[::-1]
            assert page.evaluate('() => MW.getLine(MW.Composer.linkedLine)') == stored
            action('update')
            page.wait_for_function("() => !MW.Composer.pending && MW.getLine(MW.Composer.linkedLine).includes('color.hue')")
            page.evaluate('async n=>{MW.Composer.exit();await MW.Composer.edit(n);MW.Composer.run("page:edit")}',linked_line)
            assert stack()==expected[::-1],stack()
            # 用相同输入画布，验证交换两个效果的次序会改变像素，且停用完全复原。
            pixels=page.evaluate("""id=>{
              const E=MW.SceneEngine,d=structuredClone(MW.Composer.doc),A=MW.Stage.compositeTools;
              const effects=d.layers.filter(l=>l.target===id),src=d.layers.find(l=>l.id===id);
              const g=document.createElement('canvas').getContext('2d');g.canvas.width=1920;g.canvas.height=1080;
              const before=A.paintBg;
              try{
                src.type='场景';src.src='bg:street';src.keys=[E.numKey(0)];
                A.paintBg=z=>{z.fillStyle='#f04013';z.fillRect(0,0,1920,1080)};
                const sample=fx=>{d.layers=[src,...fx];E.render(g,d,8);return Array.from(g.getImageData(960,540,1,1).data)};
                const base=sample([]),one=sample(effects),two=sample([...effects].reverse());
                effects.forEach(x=>x.hidden=true);return {base,one,two,off:sample(effects)};
              }finally{A.paintBg=before}
            }""",actor)
            assert pixels['base']==pixels['off']==[240,64,19,255] and pixels['one']!=pixels['two'],pixels
            print('PASS 角色调色、打点、启停、交换、重置、删除、保存重开和绘制顺序',pixels)
            # 由真实浏览器绘制透明 PNG，走本机服务的上传、换角对照预览和确认流程。
            import base64
            action('select:'+str(actor))
            action('inspTab:props')
            page.evaluate("()=>MW.Composer.run('flipY')")
            def tracks():
                return page.evaluate("""id=>{const ls=MW.Composer.doc.layers,l=ls.find(x=>x.id===id);return [l.keys,l.flipKeys,ls.filter(x=>x.target===id)];}""",actor)
            slot=page.locator('#composer [data-slot-bind]')
            slot.select_option('["小白","default","生气"]')
            assert page.evaluate('MW.Composer.layer.src')=='bai-angry'
            slot.select_option('["小白","default"]')
            assert page.evaluate('MW.Composer.layer.src')=='bai-normal'
            initial_tracks=tracks()
            feet=[]
            for i,(w,h,pad) in enumerate([(180,640,20),(680,360,90),(360,720,220)]):
                uri=page.evaluate("""([w,h,pad])=>{const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.fillStyle='#cc2139';g.fillRect(w/5,20,w*.6,h-pad-20);return c.toDataURL()}""",[w,h,pad])
                page.evaluate("MW.Composer.run('recast')")
                idx=page.evaluate("id=>MW.Composer.doc.layers.filter(x=>['角色','常驻立绘'].includes(x.type)&&!x.lock).findIndex(x=>x.id===id)",actor)
                with page.expect_file_chooser() as file:
                    page.locator(f'[data-sfile="{idx}"]').click()
                file.value.set_files({'name':f'actor-{i}.png','mimeType':'image/png','buffer':base64.b64decode(uri.split(',')[1])})
                page.wait_for_function("i=>{const s=document.querySelector(`[data-swap=\"${i}\"]`).value;return s.startsWith('@texture/')&&MW.Casting.measure(s)?.im.naturalWidth==="+str(w)+"}",arg=idx)
                page.locator('[data-align=foot]').click();page.locator('#swAccept').click()
                assert tracks()==initial_tracks
                assert not page.evaluate('MW.Composer.layer.extra?.素材绑定')
                feet.append(page.evaluate('id=>{const l=MW.Composer.doc.layers.find(x=>x.id===id);return MW.Casting.measure(l.src).foot+(l.dy||0)}',actor))
            assert max(feet)-min(feet)<1.5,feet
            print('PASS 三种透明边距换角，动作、翻转和效果未改变，脚底坐标',feet)
            action('select:'+str(actor));action('memoryStack')
            # 第 52 轮起「回忆色调」收敛为单个调整图层（fx='adjust.layer'），不再拆成多个 color.* 图层。
            adj=page.evaluate("()=>MW.Composer.doc.layers.find(l=>l.fx==='adjust.layer')")
            assert adj and adj['target']==0 and adj['p']['saturation']=='55' and adj['p']['exposure']=='0.3' and adj['p']['glow']=='12',adj
            action('undo');assert not page.evaluate("()=>MW.Composer.doc.layers.some(l=>l.fx==='adjust.layer')") and stack()==expected[::-1]
            action('select:'+str(actor));action('wrap')
            inner=page.evaluate('MW.Composer.layer.id');action('wrap')
            outer=page.evaluate('MW.Composer.layer.id')
            assert outer!=inner and not page.locator(f'#cmTracks [data-row="{actor}"]').count()
            action('inside:'+str(outer));action('inside:'+str(inner))
            assert page.evaluate('MW.Composer.layer.id')==actor
            action('select:'+str(inner));action('select:'+str(outer));action('copy')
            copy_id=page.evaluate('MW.Composer.layer.id');assert copy_id!=outer
            groups=page.evaluate("""([root,copy])=>{
              const E=MW.SceneEngine,d=E.decode(E.encode(MW.Composer.doc)),ls=d.layers;
              const child=id=>ls.find(l=>l.parent===id);
              const src=child(child(root).id),dest=child(child(copy).id);
              const stack=id=>ls.filter(l=>l.target===id);
              const original=JSON.stringify(stack(src.id));
              stack(dest.id)[0].p.value=17;
              if(original!==JSON.stringify(stack(src.id))||stack(src.id).length!==2||stack(dest.id).length!==2)throw Error('引用没有重映射');
              const group=ls.find(l=>l.id===copy);group.hidden=true;
              if(E.framePlan(d,8).shown.some(l=>l.id===dest.id||l.target===dest.id))throw Error('隐藏组仍参与合成');
              group.parent=child(copy).id;
              try{E.decode(E.encode(d));return false;}catch(e){return e.message.includes('循环');}
            }""",[outer,copy_id]);assert groups
            action('undo');assert page.evaluate('id=>!MW.Composer.doc.layers.some(l=>l.id===id)',copy_id)
            action('save');page.wait_for_selector('#composer [data-cm=saveAs]')
            action('apply');page.wait_for_function('n=>MW.Composer.linkedLine!==n',arg=linked_line)
            page.wait_for_function('()=>!MW.S.ui.compileBusy',timeout=12000);page.wait_for_timeout(120)
            snapshots=page.evaluate("""async ()=>{
              const E=MW.SceneEngine,C=MW.Composer,first=C.linkedLine,source=MW.getLine(first);
              const data=E.decode(source);if(!data.extra.模板来源?.版本||!data.extra.实例编号)throw Error('缺少来源');
              const start=performance.now();
              for(let i=1;i<100;i++)await C.run('apply');
              const buildMs=performance.now()-start;
              const rows=MW.lines().slice(first-1,first+99);
              const ids=new Set(rows.map((line,rowIdx)=>{try{return E.decode(line).extra.实例编号;}catch(err){throw Error('行解码失败 '+first+'+'+rowIdx+' sel='+MW.S.selection.line+' link='+C.linkedLine+' n='+MW.lines().length+' around='+JSON.stringify(MW.lines().slice(first-2,first+4).map(x=>x.slice(0,50)))+' :: '+err.message);}}));
              if(ids.size!==100)throw Error('实例身份重复 '+ids.size);
              const index=first+49;await C.edit(index);await C.run('flipY');if(MW.getLine(index)!==rows[49])throw Error('草稿提前写回');await C.run('update');C.exit();await MW.compileNow();
              const after=MW.lines().slice(first-1,first+99);
              const changed=rows.flatMap((line,i)=>line!==after[i]?[i]:[]);
              return {changed,buildMs,keys:after.reduce((n,l)=>n+E.decode(l).layers.reduce((a,b)=>a+b.keys.length,0),0)};
            }""")
            assert snapshots['changed']==[49],snapshots
            print('PASS 两层组合、复制重映射、循环拒绝、模板来源、100 个实例隔离',snapshots)
            await_seq=page.evaluate("""async()=>{await MW.setMode('pro');MW.S.doc.rgl='<wait>:30';MW.S.doc.overrides.lines={};MW.S.selection.line=1;await MW.compileNow();return MW.S.tl.totalFrames;}""")
            assert await_seq==30
            page.locator('#tlSequence').click();page.locator('#sqName').fill('第一幕');page.locator('#sqPreview').click()
            page.wait_for_function("()=>!document.querySelector('#sqApply').disabled")
            assert page.evaluate('MW.S.doc.rgl')=='<wait>:30'
            page.locator('#sqApply').click();page.wait_for_selector('#tlLanes [data-sequence]')
            page.locator('#tlSequence').click();page.locator('#sqAppend').click();page.locator('#sqName').fill('场外')
            page.locator('#sqText').fill('<wait>:20\n<wait>:20\n<wait>:20');page.locator('#sqMode').select_option('markers')
            page.locator('#sqFrames').fill('100');page.locator('#sqStart').fill('10');page.locator('#sqTrack').fill('2')
            page.locator('#sqMarkers').fill('登场,20,30\n转身,40,29');page.locator('#sqPreview').click()
            page.wait_for_function("()=>document.querySelector('#sqConflicts').textContent.includes('递增')")
            assert page.locator('#sqApply').is_disabled()
            page.locator('#sqMarkers').fill('登场,20,30\n转身,40,80');page.locator('#sqPreview').click()
            page.wait_for_function("()=>!document.querySelector('#sqApply').disabled")
            page.locator('#sqApply').click();page.wait_for_function('()=>MW.S.tl.sequences?.length===2')
            assert page.evaluate('MW.S.tl.totalFrames')==110
            original=page.evaluate('MW.S.doc.rgl')
            page.locator('#tlLanes [data-sequence="3"]').click();page.locator('#tlSequenceScope').click()
            assert page.evaluate('MW.S.doc.rgl')==original
            assert page.locator('#tlLanes [data-sequence]').count()==2
            page.evaluate('MW.undo()');page.wait_for_function('()=>MW.S.tl.sequences?.length===1')
            page.evaluate('MW.redo()');page.wait_for_function('()=>MW.S.tl.sequences?.length===2')
            assert page.evaluate('MW.S.doc.rgl')==original
            print('PASS 总剪辑台预览、追加、标记顺序校验、折叠、进入细调、撤销重做')
            page.locator('#tlSequence').click();page.locator('#sqGlobal').click()
            page.locator('#gwForm [name=kind]').select_option('subtitle')
            page.locator('#gwForm [name=value]').fill('跨片字幕');page.locator('#gwForm [name=start]').fill('25')
            page.locator('#gwForm [name=frames]').fill('17');page.locator('#gwSave').click()
            try:
                page.wait_for_function("()=>MW.S.tl.cues.some(c=>c.id==='global.subtitle'&&c.start===25&&c.frames===17)")
            except Exception:
                print('global subtitle diagnostics', page.evaluate("""()=>({
                  dialog:document.querySelector('#modalRoot').classList.contains('open'),
                  error:document.querySelector('#gwError')?.textContent,
                  fields:[...document.querySelectorAll('#gwForm input')].map(x=>[x.name,x.value,x.validity.valid]),
                  busy:MW.S.ui.compileBusy,compileError:MW.S.ui.compileError,
                  cues:MW.S.tl.cues.map(({id,start,frames})=>[id,start,frames]),
                  hasLine:MW.S.doc.rgl.includes('# mw-global:'),diagnostics:MW.S.diags.errors})"""))
                raise
            page.locator('#tlLanes [data-global-line]').click();page.locator('#gwRemove').click()
            page.wait_for_function("()=>!MW.S.tl.cues.some(c=>c.id==='global.subtitle')")
            assert page.evaluate('MW.S.doc.rgl')==original
            print('PASS 全局字幕添加和移除')
            result=page.evaluate("""async()=>{
              const S=MW.S,E=MW.SceneEngine,clock=()=>performance.now();
              S.doc.rgl=Array.from({length:1200},(_,i)=>`[小白]:压力测试第${i+1}句`).join('\\n');
              S.doc.overrides.lines={};S.ui.timelineMode='pro';
              const start=clock();await MW.compileNow();const compile=clock()-start;
              if(S.tl.stmts.length!==1200)throw Error('剧本数量错误 '+S.tl.stmts.length);
              const orig=JSON.stringify(S.doc),mark=clock();
              MW.Timeline.setZoom(30);MW.Timeline.fit();const zoom=clock()-mark;
              const filter=document.querySelector('#tlFilter'),ft=clock();filter.selectedIndex=1;filter.dispatchEvent(new Event('change'));
              filter.selectedIndex=0;filter.dispatchEvent(new Event('change'));const filterMs=clock()-ft;
              const input=document.querySelector('#tlJump'),st=clock();input.value='第999句';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
              const search=clock()-st;if(S.selection.line!==999)throw Error('搜索未定位 '+S.selection.line);
              MW.Timeline.setZoom(74);await new Promise(requestAnimationFrame);
              const visible=document.querySelectorAll('#tlLanes [data-track="0"]').length;
              if(visible>=500||!document.querySelector('#tlLanes [data-line="999"]'))throw Error('长稿视窗定位失败 '+visible);
              input.value='#1';input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
              if(!document.querySelector('#tlLanes [data-line="1"]'))throw Error('跳回开头丢失片段');
              if(JSON.stringify(S.doc)!==orig)throw Error('缩放筛选改稿');
              const layer=i=>({id:i+1,type:'文字',name:'对象'+i,src:'甲',a:0,b:150,p:{},fx:'',keys:Array.from({length:24},(_,j)=>E.numKey(j*6,100+i%20*85,100+Math.floor(i/20)*70,40,0,90,'匀速'))});
              const d={name:'规模',n:150,fps:30,layers:Array.from({length:220},(_,i)=>layer(i))};
              const raw=E.encode(d),copy=E.decode(raw);if(copy.layers.length!==220||copy.layers[219].keys.length!==24)throw Error('规模往返');
              const p=clock();for(let i=0;i<120;i++)E.framePlan(copy,i);const plan=clock()-p;
              const canvas=document.createElement('canvas');canvas.width=1920;canvas.height=1080;const g=canvas.getContext('2d');
              const begin=clock();for(let i=0;i<10;i++){E.render(g,copy,i);g.getImageData(0,0,1,1);}const draw=clock()-begin;
              return {ua:navigator.userAgent,threads:navigator.hardwareConcurrency,compile,zoom,filterMs,search,visible,plan,draw,bytes:new TextEncoder().encode(raw).length};
            }""")
            print('PASS 1200 句、220 个对象、5280 个点',result,flush=True)
            play=page.evaluate("""async()=>{
              MW.S.sound=false;MW.S.tts=false;MW.seekFrame(0);const start=performance.now();let ticks=0;
              MW.play();while(performance.now()-start<1100){await new Promise(requestAnimationFrame);ticks++;}
              MW.pause();return {elapsed:performance.now()-start,ticks,frame:MW.S.time,fps:MW.S.tl.fps};
            }""")
            assert play['frame']>0 and play['ticks']>1,play
            print('PASS 长剧本实际播放',play,flush=True)
            package=page.evaluate(r"""async()=>{
              const E=MW.SceneEngine,S=MW.S,doc={name:'区间回归',n:60,fps:30,markers:[{t:10,name:'入'},{t:30,name:'出'}],layers:[{id:1,type:'文字',name:'对象',src:'甲',a:0,b:60,p:{},fx:'',keys:[0,10,20,30,59].map(t=>E.numKey(t,t,540,100,0,100,'匀速')),flipKeys:[{t:16,x:true,y:null},{t:24,x:false,y:null}]}]};
              for(const mode of ['stretch','wait','loop']){
                const d=structuredClone(doc);E.retimeRegion(d,80,10,30,mode);const copy=E.decode(E.encode(d)),l=copy.layers[0];
                if(copy.n!==80||copy.markers[1].t!==50||E.pose(l,55).x!==35||E.pose(l,5).x!==5)throw Error('固定区间偏移 '+mode);
                if(mode==='stretch'&&E.pose(l,30).x!==20||mode==='wait'&&E.pose(l,25).x!==10||mode==='loop'&&(!E.flipState(l,36).x||E.flipState(l,32).x||E.pose(l,40).x!==20))throw Error('区间重排错误 '+mode);
              }
              const seq='# mw-sequence:'+JSON.stringify({id:'time-map',name:'时序',mode:'markers',frames:100,markers:[['登场',20,30],['转身',40,80]]});
              S.doc.rgl='[小白]:对白测试\n'+seq+'\n'+E.encode(doc);S.doc.overrides.lines={};await MW.compileNow();await MW.setLineFade(1,9);await MW.compileNow();
              const cue=S.tl.cues.find(c=>c.kind==='compose');if(!cue||E.cueTime(doc,cue,30)!==20||E.cueTime(doc,cue,80)!==40)throw Error('分段回采失败 '+JSON.stringify(cue));
              const id=MW.getOv(1).id,seg=S.tl.segments.find(s=>s.line===3&&s.frames>0);if(!seg)throw Error('没有合成片段');
              const thumb=MW.Stage.renderThumb(seg,288,162),frame=document.createElement('canvas');frame.width=288;frame.height=162;MW.Stage.renderFrame(frame,seg.end-1);
              if(thumb.toDataURL()!==frame.toDataURL())throw Error('缩略图和预览不一致');
              for(const compat of [false,true]){
                const out=await MW.api.exportDoc(S.doc,'rgl',compat),back=await MW.api.importEcho({rgl:out.content,media:'',chars:''});
                if(back.rgl!==S.doc.rgl||back.lineSettings?.lines[1]?.id!==id||back.lineSettings.lines[1].fade.frames!==9)throw Error('剧本回导错误 '+compat);
              }
              await MW.api.save('回归临时工程',S.doc);const saved=await MW.api.load('回归临时工程');
              if(saved.doc.rgl!==S.doc.rgl||saved.doc.overrides.lines[1].id!==id)throw Error('保存重开失败');
              return {rgpj:(await MW.api.exportDoc(S.doc,'rgpj')).content,id};
            }""")
            target=Path(projects)/'演出工程.rgpj';target.write_text(package['rgpj'],encoding='utf8')
            back=page.evaluate("""async path=>{const {doc}=await MW.api.rgpjOpen(path,'剧本');const ov=doc.overrides.lines[1];return [ov.id,ov.fade.frames,doc.rgl.includes('mw-sequence:'),doc.rgl.includes('<compose>')];}""",str(target))
            assert back==[package['id'],9,True,True],back
            print('PASS 三种区间重排、分段标记采样、预览缩略图、普通和回声文本、工程和 RGPJ 重开')
            browser.close()
        print('PASS 真实浏览器稳定 ID 与复制、AVG/普通检查器淡入、Timeline cue、演出台回归')
    finally:
        proc.terminate()
        proc.wait(timeout=10)
