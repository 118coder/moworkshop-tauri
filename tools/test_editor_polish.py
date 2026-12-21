# -*- coding: utf-8 -*-
"""本轮界面打磨回归（隔离临时服务 / 临时工程 / 本机 Edge）。

覆盖：顶栏按钮去重与统一、左侧栏入口与回声图标、设置里的五种指令显示语言、
多语言语法高亮同色、AVG 卡片上移/下移/更多、工作台播放条不裁切、
专业/AVG 卡片类型标签同色、普通模式视频页三栏布局与上传/选中/插入、
查找替换两行回声样式、AI 接口卡片（五格式/Key 眼睛/模型识别/本机代理对话）。
"""
import json, os, socket, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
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


def test(page, url, mock_ai):
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.set_default_timeout(9000)
    page.add_init_script("localStorage.setItem('mw.tourDone','1')")

    page.goto(url + '?mode=pro', wait_until='networkidle')
    page.wait_for_selector('#coordsBtn')
    page.evaluate("()=>{try{MW.Dialogs.close();}catch{};try{MW.Atelier?.finish?.()}catch{}}")
    page.evaluate("MW.CommandZh.setLanguage('zh-CN')")

    # ---- 顶栏去重 + 左侧栏按钮 + 设置语言 ----
    assert page.evaluate("document.querySelectorAll('.topbar #problemsBtn,.topbar #aiBtn,.topbar #settingsBtn').length") == 0
    assert page.evaluate("()=>['problemsBtn','settingsBtn','aiBtn'].every(id=>!!document.querySelector('#echoRail #'+id))")
    page.locator('#echoRail #problemsBtn').click()
    page.wait_for_function("document.querySelector('#modalRoot').classList.contains('open')")
    page.evaluate("MW.Dialogs.close()")
    page.locator('#echoRail #settingsBtn').click()
    page.wait_for_selector('#setCommandLang')
    opts = page.locator('#setCommandLang option').evaluate_all("els=>els.map(e=>[e.value,e.textContent])")
    assert [o[0] for o in opts] == ['raw', 'zh-CN', 'zh-TW', 'ja', 'ko'], opts
    page.select_option('#setCommandLang', 'ja')
    page.wait_for_function("MW.CommandZh.language()==='ja'")
    assert '日本語' in (page.locator('#commandLanguage').text_content() or '')
    assert page.evaluate("MW.CommandZh.show('<interactive:turn>:weaken=dim')") == '<インタラクティブ:二人交互>:弱体化=暗転'
    page.evaluate("MW.Dialogs.close()")
    page.locator('#commandLanguage').click()
    page.wait_for_function("MW.CommandZh.language()==='raw'")
    assert (page.locator('#commandLanguage').text_content() or '') == '指令原文'
    page.locator('#commandLanguage').click()
    page.wait_for_function("MW.CommandZh.language()==='ja'")
    # 刷新后保持上次选择
    page.reload(wait_until='networkidle')
    page.wait_for_selector('#coordsBtn')
    assert page.evaluate("MW.CommandZh.language()") == 'ja'
    assert '日本語' in (page.locator('#commandLanguage').text_content() or '')
    page.evaluate("MW.CommandZh.setLanguage('zh-CN')")
    print('PASS 顶栏去重、左侧栏入口、设置五语言与持久化')

    # ---- 多语言语法高亮同色 ----
    assert page.evaluate("typeof MW.RGLEditor?.highlightLine==='function'")
    for src in ['<set:inline_method_apply>:animation', '<interactive:turn>:weaken=dim', '<interactive:host>:host=甲,major=left', '<interactive:off>:', '<fx:particle.snow_m>:time=(0,0),amount=(110,110)']:
        seqs = {}
        for lang in ['raw', 'zh-CN', 'zh-TW', 'ja', 'ko']:
            out = page.evaluate("""({lang,src})=>{
              MW.CommandZh.setLanguage(lang,{emit:false});
              const view=MW.CommandZh.show(src);
              return {view, html: MW.RGLEditor.highlightLine(view)};
            }""", {'lang': lang, 'src': src})
            classes = [part.split('"')[1] for part in out['html'].split('class=')[1:]]
            assert classes, (lang, out)
            seqs[lang] = classes
        assert len({tuple(v) for v in seqs.values()}) == 1, (src, seqs)
    page.evaluate("MW.CommandZh.setLanguage('zh-CN')")
    print('PASS 五种语言语法高亮同一套颜色')

    # ---- AVG 卡片上移/下移/更多 ----
    page.evaluate("MW.setMode('avg')")
    page.wait_for_function("MW.S.mode==='avg'")
    page.wait_for_selector('#avgBlocks .avg-blk .avg-card-actions')
    base = page.evaluate("MW.S.doc.rgl")
    first = page.locator('#avgBlocks .avg-blk').first
    first.hover()
    first.locator('[data-avg-card-act="down"]').click()
    page.wait_for_timeout(350)
    assert page.evaluate("MW.S.doc.rgl") != base
    page.evaluate("MW.undo()")
    page.wait_for_timeout(300)
    second = page.locator('#avgBlocks .avg-blk').nth(1)
    second.hover()
    second.locator('[data-avg-card-act="up"]').click()
    page.wait_for_timeout(350)
    assert page.evaluate("MW.S.doc.rgl") != base
    page.evaluate("MW.undo()")
    page.wait_for_timeout(300)
    first = page.locator('#avgBlocks .avg-blk').first
    first.hover()
    first.locator('[data-avg-card-act="more"]').click()
    page.wait_for_selector('#ctxRoot .ctx-menu .ctx-item')
    assert page.locator('#ctxRoot .ctx-menu .ctx-item').count() >= 6
    page.keyboard.press('Escape')
    page.wait_for_timeout(150)
    print('PASS AVG 卡片上移/下移/更多菜单')

    # ---- 专业模式与 AVG 类型标签同色 ----
    def badges(mode):
        page.mouse.move(0, 0)
        page.evaluate("m=>MW.setMode(m)", mode)
        page.wait_for_function("m=>MW.S.mode===m", arg=mode)
        page.wait_for_timeout(350)
        return page.evaluate("""()=>{
          const scope=MW.S.mode==='pro'?'#scriptList ':'#avgBlocks ';
          const out={};
          for(const kind of ['dialog','narration','scene','perf','logic','note']){
            const cards=[...document.querySelectorAll(scope+'.mw-card.kind-'+kind)];
            const card=cards[0];
            if(!card)continue;
            const badge=card.querySelector('.hd .kind');
            const title=card.querySelector('.mw-card-title');
            if(!badge)continue;
            const wasSel=card.classList.contains('selected');
            // 取色时先关掉过渡：去掉 selected 的一瞬间 background-color 正在过渡，浏览器会给出 oklab 插值而不是最终色
            const wasTr=card.style.transition;
            card.style.transition='none';
            if(wasSel)card.classList.remove('selected');
            const bc=getComputedStyle(badge), cc=getComputedStyle(card), tc=title?getComputedStyle(title):null;
            const row={
              cardBg:cc.backgroundColor, rail:cc.borderLeftColor, border:cc.borderTopColor,
              badgeBg:bc.backgroundColor, badgeFg:bc.color, badgeFs:bc.fontSize, badgeFf:bc.fontFamily,
              titleColor:tc?tc.color:null, titleFs:tc?tc.fontSize:null, titleFw:tc?tc.fontWeight:null, titleFf:tc?tc.fontFamily:null,
            };
            if(wasSel)card.classList.add('selected');
            card.style.transition=wasTr;
            out[kind]=row;
          }
          return out;
        }""")

    pro = badges('pro')
    avg = badges('avg')
    common = [k for k in ('note', 'logic', 'scene', 'dialog', 'narration', 'title') if k in pro and k in avg]
    assert len(common) >= 3, (pro, avg)
    for kind in common:
        assert pro[kind] == avg[kind], (kind, pro[kind], avg[kind])
    page.evaluate("MW.setMode('pro')")
    page.wait_for_function("MW.S.mode==='pro'")
    print('PASS 专业模式与 AVG 卡片类型标签同色')

    # ---- 工作台播放条不裁切 ----
    page.set_viewport_size({'width': 1280, 'height': 800})
    page.wait_for_timeout(300)
    info = page.evaluate("""()=>{
      const t=document.querySelector('#transport'), cs=getComputedStyle(t), r=t.getBoundingClientRect();
      const kids=[...t.children].filter(c=>c.offsetParent&&!c.hidden);
      return {ov:cs.overflow, n:kids.length, ok:kids.every(c=>{
        const b=c.getBoundingClientRect();
        return b.left>=r.left-1&&b.right<=r.right+1&&b.top>=r.top-1&&b.bottom<=r.bottom+1;
      })};
    }""")
    assert info['ov'] == 'visible' and info['n'] > 0 and info['ok'], info
    page.set_viewport_size({'width': 1440, 'height': 900})
    print('PASS 工作台监看播放条完整可见')

    # ---- 普通模式视频页（与其它媒体页同布局） ----
    page.evaluate("async()=>{await MW.setMode('normal');await MWEcho.reload();await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput:not([readonly])')
    page.wait_for_timeout(200)
    page.locator('[data-open="media-Pos"]').click()
    page.wait_for_timeout(300)
    pos = page.evaluate("""()=>['.en-center','.en-tabbar','#enSearch','.en-grid','.en-right','.en-actions'].map(s=>!!document.querySelector('#echoNormal '+s))""")
    assert all(pos), pos
    page.locator('[data-open="media-Video"]').click()
    page.wait_for_timeout(450)
    vid = page.evaluate("""()=>['.en-center','.en-tabbar','#enSearch','.en-grid','.en-right','.en-actions'].map(s=>!!document.querySelector('#echoNormal '+s))""")
    assert vid == pos, (pos, vid)
    page.evaluate("""async()=>{
      const cv=document.createElement('canvas'),ctx=cv.getContext('2d');cv.width=96;cv.height=64;
      const stream=cv.captureStream(10),rec=new MediaRecorder(stream,{mimeType:'video/webm'}),chunks=[];
      rec.ondataavailable=e=>chunks.push(e.data);rec.start();
      for(let i=0;i<5;i++){ctx.fillStyle=i%2?'blue':'orange';ctx.fillRect(0,0,96,64);await new Promise(r=>setTimeout(r,110));}
      await new Promise(r=>{rec.onstop=r;rec.stop()});stream.getTracks().forEach(t=>t.stop());
      const file=new File(chunks,'短片.webm',{type:'video/webm'}),dt=new DataTransfer();dt.items.add(file);
      const input=document.querySelector('#echoNormal [data-video-file]');input.files=dt.files;input.dispatchEvent(new Event('change'));
    }""")
    page.wait_for_selector('#echoNormal .en-video-card')
    page.locator('#echoNormal .en-video-card').first.click()
    page.wait_for_selector('#echoNormal .en-video-preview')
    assert page.locator('#echoNormal video.en-video-preview').count() == 1
    assert page.locator('[data-video-insert]').count() == 1
    btn_styles = page.evaluate("""()=>{
      const btns=[...document.querySelectorAll('#echoNormal .en-actions button')].filter(b=>b.offsetParent);
      const key=b=>b.hasAttribute('data-video-upload')?'upload':b.hasAttribute('data-video-refresh')?'refresh':b.hasAttribute('data-video-insert')?'insert':b.hasAttribute('data-video-copy')?'copy':'other';
      return btns.map(b=>{const cs=getComputedStyle(b);return {key:key(b),variant:b.classList.contains('variant'),svg:!!b.querySelector('svg'),
        h:Math.round(b.getBoundingClientRect().height),fs:cs.fontSize,fw:cs.fontWeight,bg:cs.backgroundColor,color:cs.color};});
    }""")
    assert [x['key'] for x in btn_styles] == ['upload', 'refresh', 'insert', 'copy'], btn_styles
    assert all(x['variant'] and x['svg'] for x in btn_styles), btn_styles
    assert len({(x['h'], x['fs'], x['fw'], x['bg'], x['color']) for x in btn_styles}) == 1, btn_styles
    page.evaluate("""()=>{window.__videoInsert=null;window.__oldAddVideo=MW.Timeline.openAddVideo;MW.Timeline.openAddVideo=(...a)=>{window.__videoInsert=a;};}""")
    page.locator('[data-video-insert]').click()
    assert page.evaluate("window.__videoInsert && window.__videoInsert[0]==='video.bg'")
    print('PASS 普通模式视频页三栏布局、上传、选中预览与插入')

    # ---- 查找替换：回声工坊两行样式 ----
    page.evaluate("async()=>{await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput:not([readonly])')
    page.locator('#rglInput').click()
    page.wait_for_timeout(100)
    page.keyboard.press('Control+f')
    page.wait_for_selector('#rglFindBar:not([hidden])')
    page.wait_for_timeout(150)
    fi = page.evaluate("""()=>{
      const bar=document.querySelector('#rglFindBar');
      const rows=[...bar.querySelectorAll('.rgl-findbar-row')];
      const box=e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};
      const rx=bar.querySelector('.rgl-find-regex');
      return {rows:rows.length,labels:[...bar.querySelectorAll('.rgl-find-label')].map(e=>e.textContent),
        bg:getComputedStyle(bar).backgroundColor, rxBg:getComputedStyle(rx).backgroundColor,
        q:box(bar.querySelector('#rglFindQ')), r:box(bar.querySelector('#rglFindR')),
        rx:box(rx), find:box(bar.querySelector('[data-ract=findNext]')), replace:box(bar.querySelector('[data-ract=replace]'))};
    }""")
    assert fi['rows'] == 2 and fi['labels'] == ['查找：', '替换：'], fi
    assert abs(fi['rx']['x'] - fi['replace']['x']) <= 1 and abs((fi['find']['x'] - fi['replace']['x']) - 82) <= 2, fi
    assert fi['bg'] == 'rgb(240, 240, 240)' and fi['rxBg'] == 'rgb(206, 212, 218)', fi
    page.fill('#rglFindQ', '雪')
    page.check('#rglRegex')
    page.fill('#rglFindR', '雪')
    assert page.is_checked('#rglRegex')
    page.keyboard.press('Escape')
    page.wait_for_timeout(150)
    assert page.locator('#rglFindBar').is_hidden()
    print('PASS 查找替换两行回声样式与正则勾选')

    # ---- 左侧栏图标：回声已有功能用回声图标 ----
    icons = page.evaluate("""()=>{
      const rail=[...document.querySelectorAll('#echoRail .echo-ico')];
      const tools=[...document.querySelectorAll('.en-left-tools .echo-ico')];
      const custom=[...document.querySelectorAll('.en-left-tools svg use')].map(u=>u.getAttribute('href'));
      const ok=el=>{const cs=getComputedStyle(el);return (cs.maskImage||cs.webkitMaskImage||'').includes('assets/echo/icons/')};
      return {rail:rail.map(e=>e.dataset.ico), tools:tools.map(e=>e.dataset.ico), custom,
        masks:[...rail,...tools].every(ok)};
    }""")
    assert icons['rail'] == ['project', 'script', 'import', 'open', 'display', 'template', 'setting'], icons
    assert icons['tools'] == ['save', 'setting', 'import', 'export', 'close'], icons
    assert '#i-echo-download' in icons['custom'] and '#i-echo-folder-search' in icons['custom'], icons
    assert icons['masks'], icons
    print('PASS 左侧栏沿用回声图标并保留自创图标')

    # ---- AI 接口卡片、模型识别、本机代理（模拟上游，不依赖外网） ----
    page.evaluate("()=>{try{MW.Dialogs.close();}catch{}}")
    page.evaluate("MW.Dialogs.openSettings('ai')")
    page.wait_for_selector('#aiFormat')
    opts = page.locator('#aiFormat option').evaluate_all("els=>els.map(e=>[e.value,e.textContent])")
    assert [o[0] for o in opts] == ['anthropic', 'chat', 'responses', 'google-interactions', 'google-generate'], opts
    page.fill('#aiBase', mock_ai + '/v1')
    page.select_option('#aiFormat', 'chat')
    page.fill('#aiKey', 'mock-key')
    page.click('#aiKeyEye')
    assert page.evaluate("document.querySelector('#aiKey').type") == 'text'
    page.click('#aiKeyEye')
    assert page.evaluate("document.querySelector('#aiKey').type") == 'password'
    page.fill('#aiModel', '')
    page.click('#aiDetect')
    page.wait_for_function("()=>document.querySelector('#aiModelsBox') && !document.querySelector('#aiModelsBox').hidden", timeout=15000)
    ids = page.locator('#aiModelPick option').evaluate_all("els=>els.map(e=>e.value)")
    assert 'deepseek-v4.1-flash-1214' in ids and 'mock-echo-model' in ids, ids
    page.select_option('#aiModelPick', 'deepseek-v4.1-flash-1214')
    assert page.evaluate("document.querySelector('#aiModel').value") == 'deepseek-v4.1-flash-1214'
    page.click('#aiTest')
    page.wait_for_function("()=>document.querySelector('#aiTestOut').textContent.includes('连接成功')", timeout=15000)
    page.evaluate("MW.Dialogs.close()")
    page.locator('#echoRail #aiBtn').click()
    page.wait_for_selector('#aiInput')
    page.fill('#aiInput', '检查一下')
    page.click('#aiSend')
    page.wait_for_function("""()=>{const m=[...document.querySelectorAll('#aiChat .msg.bot')].at(-1);return m && !m.querySelector('.typing') && m.textContent.includes('模拟接口已连通')}""", timeout=15000)
    last_msg = page.evaluate("()=>[...document.querySelectorAll('#aiChat .msg.bot')].at(-1).textContent")
    assert '在线模型失败' not in last_msg, last_msg
    page.evaluate("MW.Dialogs.close()")
    page.evaluate("localStorage.removeItem('mw.ai')")
    print('PASS AI 接口卡片、五格式、模型识别、代理连接与在线对话')

    # ---- 归一化 Tab 补全：互动/音效魔术/节奏音为选项卡，互动含退出模式 ----
    page.evaluate("async()=>{await MWEcho.openScript();}")
    page.wait_for_selector('#rglInput:not([readonly])')
    page.locator('#rglInput').click()
    page.keyboard.press('Control+End')
    page.keyboard.press('Enter')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    top = page.locator('#rglPopup button').all_text_contents()
    assert '互动' in top and '全局变声' in top and '节奏音' in top, top
    assert not any(t.startswith('互动·') or t.startswith('节奏音 ·') or t.startswith('全局变声 ·') for t in top), top
    assert not any('注释写法' in t for t in top), top
    assert not any(t in ('镜头', '粒子', '幕布', '转场', '立绘动作', '天气', '道具') for t in top), top
    assert '特效' in top and '标题' not in top and '视频' not in top, top
    page.locator('#rglPopup button').filter(has_text='互动').click()
    page.wait_for_timeout(120)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    sub = page.locator('#rglPopup button').all_text_contents()
    assert sub == ['双人交替', '三人交替', '四人交替', '五人交替', '六人交替', '七人交替', '八人交替', '九人交替', '十人交替', '主角模式', '镜像翻转', '立绘退场', '互动设置', '退出互动模式'], sub
    page.locator('#rglPopup button').filter(has_text='主角模式').click()
    page.wait_for_timeout(150)
    last_line = "()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)"
    last = page.evaluate(last_line)
    assert last == '<互动:主角模式>:', last
    def tab_menu():
        page.keyboard.press('Tab')
        page.wait_for_selector('#rglPopup:not([hidden])')
        return page.locator('#rglPopup button').all_text_contents()
    def pick(text):
        page.locator('#rglPopup button').filter(has_text=text).first.click()
        page.wait_for_timeout(150)
    # 新语法：子命令后先选 开 / 关 / 设置…
    actions = tab_menu()
    assert actions == ['开', '关', '设置…'], actions
    pick('设置…')
    last = page.evaluate(last_line)
    assert last == '<互动:主角模式:设置>:', last
    # 设置里一路 Tab：键 → 值 → 下一个键 → 值 …… 只按 Tab 和回车写出完整的一句互动指令
    params = tab_menu()
    assert params[:3] == ['主角角色=', '主角侧=', '弱化='], params
    pick('主角角色=')
    values = tab_menu()
    assert values and '旁白' not in values, values
    pick(values[0])
    nxt = tab_menu()
    assert '，主角侧=' in nxt and '，主角角色=' not in nxt, nxt
    pick('，主角侧=')
    assert tab_menu() == ['左', '右']
    pick('右')
    nxt = tab_menu()
    pick('，弱化速度=')
    assert tab_menu()[0] == '65（默认）'
    pick('65（默认）')
    last = page.evaluate(last_line)
    assert last == f'<互动:主角模式:设置>:主角={values[0]},主角侧=右,弱化速度=65', last
    # 回译成内核写法后能被内核接受
    raw = page.evaluate("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))")
    assert raw == f'<interactive:host:settings>:host={values[0]},major=right,rate=65', raw
    # 快捷开 / 关：<互动:双人交替>:开 ↔ <interactive:turn>:on
    page.keyboard.press('Enter')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    page.locator('#rglPopup button').filter(has_text='互动').first.click()
    page.wait_for_timeout(100)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    page.locator('#rglPopup button').filter(has_text='双人交替').click()
    page.wait_for_timeout(150)
    assert tab_menu() == ['开', '关', '设置…']
    pick('开')
    last = page.evaluate(last_line)
    assert last == '<互动:双人交替>:开', last
    assert page.evaluate("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<interactive:turn>:on'
    # 互动设置：<互动:设置>:同场单席制 / 同场双席制
    page.keyboard.press('Enter')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    page.locator('#rglPopup button').filter(has_text='互动').first.click()
    page.wait_for_timeout(100)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    page.locator('#rglPopup button').filter(has_text='互动设置').click()
    page.wait_for_timeout(150)
    last = page.evaluate(last_line)
    assert last == '<互动:设置>:', last
    assert tab_menu() == ['同场单席制', '同场双席制']
    pick('同场双席制')
    last = page.evaluate(last_line)
    assert last == '<互动:设置>:同场双席制', last
    assert page.evaluate("()=>MW.CommandZh.read(document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1))") == '<interactive:settings>:double'
    # 退出互动模式指令可插入为完整标签（此刻补全菜单已随点选关闭，直接回车换行）
    page.keyboard.press('Enter')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    page.locator('#rglPopup button').filter(has_text='互动').first.click()
    page.wait_for_timeout(100)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    page.locator('#rglPopup button').filter(has_text='退出互动模式').click()
    page.wait_for_timeout(150)
    last = page.evaluate(last_line)
    assert last == '<互动:退出互动模式>:', last
    # 节奏音选项卡：选择森林语完整写入
    page.keyboard.press('Enter')
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    page.locator('#rglPopup button').filter(has_text='节奏音').first.click()
    page.wait_for_timeout(100)
    page.keyboard.press('Tab')
    page.wait_for_selector('#rglPopup:not([hidden])')
    beats = page.locator('#rglPopup button').all_text_contents()
    assert '森林语' in beats and '关闭节奏音' in beats, beats[:6]
    page.locator('#rglPopup button').filter(has_text='森林语').click()
    page.wait_for_timeout(150)
    last = page.evaluate("()=>document.querySelector('#rglInput').value.split(String.fromCharCode(10)).at(-1)")
    assert last == '<全局:节奏音=森林语>', last
    print('PASS 归一化 Tab 选项卡（互动/退出互动/节奏音）')

    assert not errors, errors


class MockAI(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _json(self, code, obj):
        data = json.dumps(obj).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get('Authorization') != 'Bearer mock-key':
            return self._json(401, {'error': {'message': 'bad key'}})
        if self.path.rstrip('/').endswith('/v1/models'):
            return self._json(200, {'data': [{'id': 'mock-echo-model'}, {'id': 'deepseek-v4.1-flash-1214'}]})
        self._json(404, {'error': {'message': 'not found'}})

    def do_POST(self):
        if self.headers.get('Authorization') != 'Bearer mock-key':
            return self._json(401, {'error': {'message': 'bad key'}})
        length = int(self.headers.get('Content-Length') or 0)
        body = json.loads(self.rfile.read(length) or b'{}')
        if self.path.rstrip('/').endswith('/v1/chat/completions'):
            if body.get('model') == 'deepseek-v4.1-flash-1214':
                content = json.dumps({'reply': '模拟接口已连通：收到指令', 'edits': []}, ensure_ascii=False)
            else:
                content = 'ok'
            return self._json(200, {'choices': [{'message': {'role': 'assistant', 'content': content}}]})
        self._json(404, {'error': {'message': 'not found'}})


with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
url = f'http://127.0.0.1:{port}/'
mock = ThreadingHTTPServer(('127.0.0.1', 0), MockAI)
threading.Thread(target=mock.serve_forever, daemon=True).start()
mock_ai = f'http://127.0.0.1:{mock.server_address[1]}'
with tempfile.TemporaryDirectory(prefix='polish-', dir=TMP) as projects:
    proc = subprocess.Popen([str(SERVER), '--port', str(port), '--frontend', str(FRONT), '--projects', projects],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    try:
        for _ in range(100):
            try:
                with urlopen(url, timeout=1):
                    break
            except OSError:
                time.sleep(.1)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel='msedge', headless=True)
            test(browser.new_page(viewport={'width': 1440, 'height': 900}), url, mock_ai)
            browser.close()
    finally:
        proc.terminate()
        proc.wait(timeout=8)
        mock.shutdown()
        mock.server_close()
