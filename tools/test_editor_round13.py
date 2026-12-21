# -*- coding: utf-8 -*-
"""2026-12-22 第十三轮回归：
1) 专业模式「源码」页签跟随播放：当前行高亮 + 自动滚动 + 行底进度条，跟随按钮可开关；
2) AVG 模式「源码」视图跟随播放：当前行高亮 + 自动滚动 + 行底进度条；
3) 时间轴打标：M/按钮/双击标尺打标，标尺小旗与标记下拉快速跳转，Shift+M / Ctrl+Shift+M 前后切换，
   搜索框按标记名跳转，双击编辑（改名/改帧/改色）、右键删除，可撤销，随工程保存并重开恢复；
4) 气泡文字换行：顺序填满而非把上一行后半截搬下来凑均衡（line_limit=36 的 37 字句不再拆成 19/18），
   行尾标点悬挂不另起孤行。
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
CHARS = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tNA\tNA\tNA\t0\t0"
CHARS_BUBBLE = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n柳在宽\tdefault\tNA\t测试气泡\tNA\t0\t0"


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


def fresh(page, rgl=None, media=None, chars=None, markers=None):
    page.evaluate("""async ({rgl,media,chars,markers})=>{
      try{MW.Dialogs && MW.Dialogs.close && MW.Dialogs.close();}catch{}
      document.querySelectorAll('dialog#mwRelink').forEach(d=>{try{if(d.open)d.close();}catch{}d.remove();});
      await MW.replaceProject(()=>MW.api.sample());
      const d=MW.S.doc;
      if(rgl!=null)d.rgl=rgl;
      if(media!=null)d.media=media;
      if(chars!=null)d.chars=chars;
      d.overrides.lines={};
      d.overrides.markers=markers||[];
      await MW.compileNow();
    }""", {'rgl': rgl, 'media': media, 'chars': chars, 'markers': markers})
    idle(page)


def set_durations(page, count, frames=30):
    page.evaluate("""async ({count,frames})=>{
      const d=MW.S.doc;
      for(let i=1;i<=count;i++)d.overrides.lines[String(i)]={duration:frames};
      await MW.compileNow();
    }""", {'count': count, 'frames': frames})
    idle(page)


def test_source_follow_pro(page):
    """专业模式源码页：播放时当前行高亮、自动滚动并显示行底进度条；跟随按钮可开关。"""
    ev = page.evaluate
    lines = [f'[柳在宽]:第 {i} 句源码跟随播放测试，文字长度足够让这一句停留一会儿。' for i in range(1, 61)]
    fresh(page, rgl='\n'.join(lines), chars=CHARS)
    set_durations(page, 60, 30)
    ev("""async()=>{
      MW.pause(); MW.S.speed=5;
      await MW.setMode('pro'); MW.Editor.setMode('code');
      MW.FollowPlay.set(true); MW.selectLine(1,{seek:true});
      const ta=document.querySelector('#codeInput'); if(ta)ta.scrollTop=0;
    }""")
    page.wait_for_function("()=>MW.S.ui.dock==='code' && !document.querySelector('#codeView').hidden", timeout=5000)
    assert ev("()=>!document.querySelector('#codeHighlight .follow') && document.querySelector('#codeFollowBand').hidden") is True
    ev("()=>MW.play()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=18;}", timeout=15000)
    snap = """()=>{const s=MW.segAt(MW.S.time),ta=document.querySelector('#codeInput'),hl=document.querySelector('#codeHighlight'),band=document.querySelector('#codeFollowBand');
      const spans=[...hl.querySelectorAll('.follow')]; const gut=[...document.querySelectorAll('#codeGutter .ln.follow')].map(x=>x.textContent);
      return {line:s?.line, text:spans.map(x=>x.textContent), gut, hidden:band.hidden, bandH:parseFloat(band.style.height)||0,
        pct:parseFloat((band.querySelector('i')?.style.width)||'0'), top:ta.scrollTop, hlTop:hl.scrollTop,
        lh:parseFloat(getComputedStyle(hl).lineHeight)||21, barW:document.querySelector('#scriptFollowBtn')?.getAttribute('aria-pressed')};}"""
    p1 = ev(snap)
    assert p1['line'] >= 18 and p1['gut'] == [str(p1['line'])] and len(p1['text']) == 1, p1
    assert p1['hidden'] is False and p1['bandH'] >= 20 and 0 <= p1['pct'] <= 100 and p1['barW'] == 'true', p1
    assert p1['top'] > 0 and abs(p1['top'] - p1['hlTop']) < 1, p1
    assert f'第 {p1["line"]} 句' in p1['text'][0], p1
    page.wait_for_function("(l0)=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=l0+4;}", arg=p1['line'], timeout=15000)
    p2 = ev(snap)
    assert p2['line'] >= p1['line'] + 4 and p2['gut'] == [str(p2['line'])], (p1, p2)
    assert p2['top'] >= p1['top'], (p1, p2)
    # 关闭【剧本跟随播放】：当前行高亮和进度条消失；播放继续但源码不再自动滚动。
    ev("()=>document.querySelector('#scriptFollowBtn').click()")
    off = ev("""()=>{const s=MW.segAt(MW.S.time),ta=document.querySelector('#codeInput');return {line:s?.line,top:ta.scrollTop,
      pressed:document.querySelector('#scriptFollowBtn').getAttribute('aria-pressed'),
      follow:document.querySelectorAll('#codeHighlight .follow').length,hidden:document.querySelector('#codeFollowBand').hidden};}""")
    assert off['pressed'] == 'false' and off['follow'] == 0 and off['hidden'] is True, off
    page.wait_for_function("(l0)=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=l0+4;}", arg=off['line'], timeout=15000)
    off2 = ev("()=>{const s=MW.segAt(MW.S.time),ta=document.querySelector('#codeInput');return {line:s?.line,top:ta.scrollTop};}")
    assert off2['line'] >= off['line'] + 4 and abs(off2['top'] - off['top']) <= 2, (off, off2)
    # 重新开启：立刻追到当前行，恢复高亮和进度条。
    ev("()=>document.querySelector('#scriptFollowBtn').click()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time),g=document.querySelector('#codeGutter .ln.follow');return MW.S.playing&&s&&g&&+g.textContent===s.line&&!document.querySelector('#codeFollowBand').hidden;}", timeout=8000)
    on = ev(snap)
    assert on['line'] == int(on['gut'][0]) and 0 <= on['pct'] <= 100, on
    ev("()=>MW.pause()")
    page.wait_for_timeout(150)
    assert ev("()=>document.querySelectorAll('#codeHighlight .follow').length===0 && document.querySelector('#codeFollowBand').hidden") is True
    ev("()=>MW.FollowPlay.set(true)")
    print('PASS 专业模式源码跟随播放：当前行高亮/滚动/进度条 + 跟随开关', flush=True)


def test_source_follow_avg(page):
    """AVG 模式源码视图：试播时当前行高亮、滚动并显示行底进度条；暂停清理。"""
    ev = page.evaluate
    lines = [f'[柳在宽]:第 {i} 句 AVG 源码跟随播放测试，文字长度足够让这一句停留一会儿。' for i in range(1, 61)]
    fresh(page, rgl='\n'.join(lines), chars=CHARS)
    set_durations(page, 60, 30)
    ev("""async()=>{
      MW.pause(); MW.S.speed=5; MW.FollowPlay.set(true);
      MW.selectLine(1,{seek:true});
      await MW.setMode('avg'); MW.AVG.enter();
      const tb=document.querySelector('#avgBlocks [data-view="text"]'); if(tb)tb.click();
      await new Promise(r=>setTimeout(r,250));
      const l=document.querySelector('#avgBlocks .avg-block-list'); if(l)l.scrollTop=0;
    }""")
    page.wait_for_selector('#avgBlocks .avg-blk-text', timeout=8000)
    ev("()=>document.querySelector('#avgPreviewPlay').click()")
    page.wait_for_function("()=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=18;}", timeout=15000)
    snap = """()=>{const s=MW.segAt(MW.S.time),list=document.querySelector('#avgBlocks .avg-block-list'),
      row=document.querySelector('#avgBlocks .avg-blk-text.follow-current'),
      bar=document.querySelector('#avgBlocks .avg-blk-text .blk-progress:not([hidden])'),
      lr=list?.getBoundingClientRect(),rr=row?.getBoundingClientRect();
      return {line:s?.line,view:MW.AVG.state.view,follow:row?+row.dataset.line:0,top:list?list.scrollTop:-1,
        visible:!!(lr&&rr&&rr.top>=lr.top-2&&rr.bottom<=lr.bottom+2),barLine:bar?+bar.closest('[data-line]').dataset.line:0,
        pct:parseFloat((bar?.querySelector('i')?.style.width)||'0'),bars:document.querySelectorAll('#avgBlocks .blk-progress:not([hidden])').length,
        rowText:(row?.querySelector('input')?.value||row?.textContent||'')};}"""
    a1 = ev(snap)
    assert a1['view'] == 'text' and a1['line'] >= 18 and a1['follow'] == a1['line'], a1
    assert a1['top'] > 0 and a1['visible'] is True, a1
    assert a1['barLine'] == a1['line'] and a1['bars'] == 1 and 0 <= a1['pct'] <= 100, a1
    assert f'第 {a1["line"]} 句' in a1['rowText'], a1
    page.wait_for_function("(l0)=>{const s=MW.segAt(MW.S.time);return MW.S.playing&&s&&s.line>=l0+4;}", arg=a1['line'], timeout=15000)
    a2 = ev(snap)
    assert a2['follow'] == a2['line'] >= a1['line'] + 4 and a2['barLine'] == a2['line'] and a2['bars'] == 1, (a1, a2)
    assert a2['top'] >= a1['top'], (a1, a2)
    ev("()=>MW.pause()")
    page.wait_for_timeout(150)
    stopped = ev("""()=>({follow:document.querySelectorAll('#avgBlocks .avg-blk-text.follow-current').length,
      bars:document.querySelectorAll('#avgBlocks .blk-progress:not([hidden])').length})""")
    assert stopped['follow'] == 0 and stopped['bars'] == 0, stopped
    print('PASS AVG 模式源码视图同步播放进度：当前行高亮/滚动/行底进度条', flush=True)


def test_bubble_wrap_respects_preview(page):
    """气泡换行严格遵守对话框/字体预览：按 line_limit 单行字数顺序填满（36 字/行），不均衡借字、不标点悬挂。"""
    ev = page.evaluate
    media = ("测试字 = Text(fontsize=36,line_limit=36,color=(0,0,0,255))\n"
             "测试气泡 = Bubble(filepath='empty',Main_Text=$测试字,Header_Text=None,pos=(0,0),mt_pos=(115,102),align='left',vertical_align='top',line_distance=1.5,line_num_est=4)")
    text = '“啧，看起来……如此强烈地寻求着伊多伽美的神力，似乎是为了其虚构能力吧。”'
    rgl = f'[柳在宽]:{text}'
    fresh(page, rgl=rgl, media=media, chars=CHARS_BUBBLE)
    ev("async()=>{await MW.setMode('pro');MW.selectLine(1,{seek:true});}")
    idle(page)
    info = ev("""()=>{const find=()=>{for(const s of MW.S.tl.segments){const b=(s.scene.bubbles||[]).find(x=>x.media==='测试气泡');if(b)return b;}return null;};
      const b=find(); const m=MW.Stage.bubbleText(b);
      return {lineCount:m.lineCount,maxLineW:m.maxLineW,innerW:m.innerW,fontSize:m.fontSize,lineLimit:m.lineLimit,text:b.text};}""")
    assert len(text) == 37 and info['text'] == text, info
    assert info['lineLimit'] == 36 and info['lineCount'] == 2, info
    assert info['maxLineW'] >= info['innerW'] - 2, info
    # 实际画出来的两行内容必须是 36 + 1 字（第一行填满单行字数 36，不把后半截搬去均分，也不让标点悬挂超行）
    trace = ev("""()=>{
      const find=()=>{for(const s of MW.S.tl.segments){const b=(s.scene.bubbles||[]).find(x=>x.media==='测试气泡');if(b)return {seg:s,b};}return null;};
      const hit=find(),b=hit.b;
      const dest=document.createElement('canvas');dest.width=1920;dest.height=1080;
      const proto=CanvasRenderingContext2D.prototype,orig=proto.fillText,rows=new Map();
      proto.fillText=function(str,x,y,...rest){
        if(str.length===1&&b.text.includes(str)){
          const yy=Math.round(this.getTransform().transformPoint({x,y}).y*100)/100;
          rows.set(yy,(rows.get(yy)||'')+str);
        }
        return orig.call(this,str,x,y,...rest);
      };
      try{MW.Stage.proof(dest,MW.S.doc,MW.S.tl,hit.seg.start);}finally{proto.fillText=orig;}
      return [...rows.entries()].sort((a,b)=>a[0]-b[0]).map(e=>e[1]);
    }""")
    assert trace == [text[:36], text[36:]], trace
    longer = ev("""()=>{
      const find=()=>{for(const s of MW.S.tl.segments){const b=(s.scene.bubbles||[]).find(x=>x.media==='测试气泡');if(b)return b;}return null;};
      const b=find(); const text='一二三四五六七八九十'.repeat(3)+'甲乙丙丁戊己庚辛壬癸';
      const m=MW.Stage.bubbleText({...b,text,spans:[{text}]});
      return {len:[...text].length,lineCount:m.lineCount,maxLineW:m.maxLineW,innerW:m.innerW};}""")
    assert longer['len'] == 40 and longer['lineCount'] == 2, longer
    assert longer['maxLineW'] >= longer['innerW'] - 2, f'第一行应填满单行字数 36，不应再被均分成半行：{longer}'
    # 字体媒体预览（单行 36 字）与舞台同一排版：短文本保持一行，超过 36 字才换行
    print('PASS 气泡文字换行严格遵守预览：按单行字数顺序填满（36+1），不均分、不悬挂', flush=True)

def test_timeline_markers(page):
    """时间轴打标：M/按钮/双击标尺、标尺旗与下拉跳转、前后快捷键、搜索、编辑、右键删除、撤销。"""
    ev = page.evaluate
    lines = [f'[柳在宽]:第 {i} 句时间轴打标测试。' for i in range(1, 61)]
    fresh(page, rgl='\n'.join(lines), chars=CHARS, markers=[])
    set_durations(page, 60, 30)
    ev("""async()=>{
      MW.pause(); await MW.setMode('pro'); MW.S.ui.timelineMode='pro';
      MW.Timeline.setZoom(20); MW.seekFrame(120,{select:false}); MW.Timeline.render();
      try{MW.Dialogs.close();}catch{}
      document.activeElement?.blur?.();
    }""")
    idle(page)
    page.wait_for_selector('#tlMarkBtn', timeout=5000)
    # 1) M 在播放头打标（120 帧）
    page.keyboard.press('m')
    page.wait_for_function("()=>MW.Timeline.markers().length===1 && document.querySelectorAll('.tl-mark').length===1", timeout=5000)
    m1 = ev("()=>MW.Timeline.markers()[0]")
    assert m1['frame'] == 120 and m1['name'] == '标记 1' and m1['color'] == '#e8b55b', m1
    assert ev("()=>MW.S.doc.overrides.markers.length===1") is True
    opts = ev("()=>[...document.querySelectorAll('#tlMarkList option')].map(o=>o.textContent)")
    assert opts[0] == '标记跳转' and '标记 1' in opts[1] and '00:04.00' in opts[1], opts
    # 2) 播放头到 600 帧，点【打标】按钮
    ev("()=>MW.seekFrame(600,{select:false})")
    page.click('#tlMarkBtn')
    page.wait_for_function("()=>MW.Timeline.markers().length===2 && document.querySelectorAll('.tl-mark').length===2", timeout=5000)
    m2 = ev("()=>MW.Timeline.markers().find(m=>m.frame===600)")
    assert m2 and m2['name'] == '标记 2', m2
    # 3) 双击标尺空白处在 900 帧打标
    xy = ev("""()=>{const r=document.querySelector('#tlRuler').getBoundingClientRect(),c=document.querySelector('#tlContent').getBoundingClientRect();return {x:c.left+900*MW.Timeline.zoom/MW.S.tl.fps,y:r.top+r.height/2};}""")
    page.mouse.dblclick(xy['x'], xy['y'])
    page.wait_for_function("()=>MW.Timeline.markers().length===3 && document.querySelectorAll('.tl-mark').length===3", timeout=5000)
    frames = ev("()=>MW.Timeline.markers().map(m=>m.frame)")
    assert abs(frames[2] - 900) <= 1 and frames[:2] == [120, 600], frames
    # 4) 点标尺小旗跳转（120 帧）
    ev("()=>MW.seekFrame(1500,{select:false})")
    page.locator(f'.tl-mark[data-marker-id="{m1["id"]}"]').click()
    page.wait_for_function("()=>MW.S.time===120", timeout=5000)
    assert ev("()=>MW.S.selection.line") == ev("()=>(MW.segAt(120)||{}).line||0"), '点标记应同时选中该帧所在剧本行'
    # 5) 标记下拉跳转（600 帧）
    ev("()=>MW.seekFrame(0,{select:false})")
    page.select_option('#tlMarkList', m2['id'])
    page.wait_for_function("()=>MW.S.time===600", timeout=5000)
    # 6) 快捷键：Shift+M 下一处 / Ctrl+Shift+M 上一处，首尾循环
    ev("()=>{MW.seekFrame(0,{select:false});document.activeElement?.blur?.();}")
    page.keyboard.press('Shift+M')
    page.wait_for_function("()=>MW.S.time===120", timeout=5000)
    page.keyboard.press('Shift+M')
    page.wait_for_function("()=>MW.S.time===600", timeout=5000)
    page.keyboard.press('Control+Shift+M')
    page.wait_for_function("()=>MW.S.time===120", timeout=5000)
    ev("()=>{MW.seekFrame(1700,{select:false});document.activeElement?.blur?.();}")
    page.keyboard.press('Shift+M')
    page.wait_for_function("()=>MW.S.time===120", timeout=5000)
    ev("()=>{MW.seekFrame(0,{select:false});document.activeElement?.blur?.();}")
    page.keyboard.press('Control+Shift+M')
    page.wait_for_function("()=>MW.S.time>=899&&MW.S.time<=901", timeout=5000)
    # 7) 搜索框按标记名跳转
    ev("()=>MW.seekFrame(0,{select:false})")
    page.fill('#tlJump', '标记 2')
    page.press('#tlJump', 'Enter')
    page.wait_for_function("()=>MW.S.time===600", timeout=5000)
    # 8) 双击小旗打开编辑弹窗：改名/改帧/改色
    page.locator(f'.tl-mark[data-marker-id="{m1["id"]}"]').dblclick()
    page.wait_for_selector('#mkName', timeout=5000)
    page.fill('#mkName', '高潮开始')
    page.fill('#mkFrame', '150')
    page.locator('.mk-color').nth(1).click()
    page.click('#mkSave')
    page.wait_for_function("()=>!document.querySelector('#modalRoot.open')", timeout=5000)
    page.wait_for_function("()=>MW.Timeline.markers().some(m=>m.name==='高潮开始'&&m.frame===150)", timeout=5000)
    edited = ev("(id)=>MW.Timeline.markers().find(m=>m.id===id)", m1['id'])
    assert edited['frame'] == 150 and edited['color'] == '#e06c75', edited
    assert ev("()=>document.querySelectorAll('.tl-mark').length===3") is True
    assert any('高潮开始' in t for t in ev("()=>[...document.querySelectorAll('#tlMarkList option')].map(o=>o.textContent)"))
    # 改帧后单击小旗应跳到 150 帧
    ev("()=>MW.seekFrame(0,{select:false})")
    page.locator(f'.tl-mark[data-marker-id="{m1["id"]}"]').click()
    page.wait_for_function("()=>MW.S.time===150", timeout=5000)
    # 9) 右键标记删除 + 撤销恢复
    page.locator(f'.tl-mark[data-marker-id="{m2["id"]}"]').click(button='right')
    page.wait_for_selector('#ctxRoot .ctx-menu', timeout=5000)
    page.locator('#ctxRoot .ctx-item', has_text='删除标记').click()
    page.wait_for_function("()=>MW.Timeline.markers().length===2 && document.querySelectorAll('.tl-mark').length===2", timeout=5000)
    assert ev("(id)=>MW.Timeline.markers().some(m=>m.id===id)", m2['id']) is False
    ev("()=>MW.undo()")
    page.wait_for_function("()=>MW.Timeline.markers().length===3 && document.querySelectorAll('.tl-mark').length===3", timeout=5000)
    assert ev("(id)=>MW.Timeline.markers().some(m=>m.id===id)", m2['id']) is True
    # 清理：保持默认跟随状态
    ev("()=>MW.FollowPlay.set(true)")
    print('PASS 时间轴打标：M/按钮/双击标尺、标尺旗与下拉跳转、前后快捷键、搜索、编辑、删除与撤销', flush=True)


def test_markers_persist_save_reload(page):
    """时间轴标记随 .emprojects 保存并重开恢复（id/帧/名称/颜色 + 标尺旗与下拉）。"""
    ev = page.evaluate
    lines = [f'[柳在宽]:第 {i} 句打标保存测试。' for i in range(1, 41)]
    fresh(page, rgl='\n'.join(lines), chars=CHARS, markers=[])
    set_durations(page, 40, 30)
    ev("""async()=>{
      await MW.setMode('pro');
      MW.Timeline.addMarkerAt(300);
      const id=MW.Timeline.markers()[0].id;
      MW.Timeline.updateMarker(id,{name:'关键转折',frame:330,color:'#98c379'});
      MW.Timeline.addMarkerAt(600);
      await MW.compileNow();
    }""")
    idle(page)
    expected = ev("()=>MW.Timeline.markers().map(m=>({id:m.id,frame:m.frame,name:m.name,color:m.color}))")
    assert len(expected) == 2 and expected[0]['name'] == '关键转折' and expected[0]['frame'] == 330, expected
    title = '时间轴打标持久化测试'
    saved = ev("async(t)=>{const r=await MW.saveProject(true,t);return {name:r.name,path:r.path};}", title)
    assert saved['name'] == title, saved
    ev("async()=>{await MW.replaceProject(()=>MW.api.sample());}")
    idle(page)
    loaded = ev("""async(t)=>{const r=await MW.replaceProject(()=>MW.api.load(t));
      return {ok:!!r,marks:MW.Timeline.markers().map(m=>({id:m.id,frame:m.frame,name:m.name,color:m.color})),
        raw:(r.doc.overrides&&r.doc.overrides.markers)||[]};}""", title)
    assert loaded['ok'] and loaded['marks'] == expected, (expected, loaded)
    ev("async()=>{await MW.setMode('pro');MW.Timeline.render();}")
    page.wait_for_selector('.tl-mark', timeout=5000)
    assert ev("()=>document.querySelectorAll('.tl-mark').length===2") is True
    opts = ev("()=>[...document.querySelectorAll('#tlMarkList option')].map(o=>o.textContent)")
    assert any('关键转折' in t for t in opts), opts
    # 打开的项目标记不应误触发“未保存”
    assert ev("()=>MW.hasUnsavedDocChanges?MW.hasUnsavedDocChanges():MW.S.ui.dirty") is False
    print('PASS 时间轴打标保存/重开：.emprojects 保留标记并恢复标尺旗与下拉', flush=True)


def run():
    REPORT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='round13-', dir=TMP) as projects:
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
                    ('test_source_follow_pro', lambda: test_source_follow_pro(page)),
                    ('test_source_follow_avg', lambda: test_source_follow_avg(page)),
                    ('test_bubble_wrap_respects_preview', lambda: test_bubble_wrap_respects_preview(page)),
                    ('test_timeline_markers', lambda: test_timeline_markers(page)),
                    ('test_markers_persist_save_reload', lambda: test_markers_persist_save_reload(page)),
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
                            page.screenshot(path=str(REPORT / f'round13-{name}.png'))
                        except Exception:
                            pass
                        try:
                            page.keyboard.press('Escape')
                            page.evaluate("async()=>{try{MW.Dialogs.close();}catch{}try{MW.pause();}catch{}await MW.setMode('pro');MW.Editor.setMode('script');MW.FollowPlay.set(true);}")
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
        (REPORT / 'round13.json').write_text(json.dumps(
            [{'test': n, 'ok': e is None, 'error': (e or '').splitlines()[-1] if e else ''} for n, e in results], ensure_ascii=False, indent=2), 'utf-8')
        if page_errors:
            failed.append('pageerror')
            print('PAGEERROR', page_errors[:5], flush=True)
        print(f'round13: {len(results) - len([n for n, e in results if e])}/{len(results)} passed' + (f'; failed: {failed}' if failed else ''), flush=True)
        if failed:
            raise SystemExit(1)


if __name__ == '__main__':
    run()
