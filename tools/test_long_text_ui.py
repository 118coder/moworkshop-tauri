"""长文本 UI 回归：所有展示用户文件名的 UI 元素塞入 30 字长文本，验证不溢出、不错位、按钮可正常显示。

覆盖：
1. 普通模式：左上工程名横幅、媒体卡片（立绘/背景/文字/气泡/音频/音乐/缺失长路径）、角色列表、页签；
2. 普通模式角色页：差分卡标题、角色名输入框；
3. 专业模式：素材库 CAST 角色卡、差分按钮、素材卡、检查器标题、剧本列表；
4. AVG 模式：左侧剧本/片段树；
5. 演出台：快捷素材芯片；
6. 设置弹窗与窄窗口（1280×800）下的按钮显示。

长文本统一为 `测试文本` 重复 7 次 + `测试`（30 字，纯汉字），所有名称按 30 字长度生成。
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TMP = ROOT / '.build-tmp'
TMP.mkdir(exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(TMP)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_paths import default_server, default_frontend  # noqa: E402

SERVER = default_server(ROOT)
FRONT = default_frontend(ROOT)
OUT = Path(os.environ['MW_TEST_OUT']) if os.getenv('MW_TEST_OUT') else None
if OUT:
    OUT.mkdir(parents=True, exist_ok=True)

LONG = ('测试文本' * 7 + '测试')[:30]
assert len(LONG) == 30, len(LONG)
SUFFIX = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥'
assert len(SUFFIX) >= 30


def L(i):
    """30 字长文本，第 30 位按序号区分，保证互不重名。"""
    return LONG[:29] + SUFFIX[i % 30]


PROJECT_NAME = LONG
MEDIA_ANIM = L(21)
MEDIA_BG = L(22)
MEDIA_TEXT = L(23)
MEDIA_AUDIO = L(24)
MEDIA_BGM = L(25)
MEDIA_BUBBLE = L(26)
MEDIA_ANIM2 = L(27)
EPISODE = L(28)
MEDIA_MISSING = L(29)
CHAR_LIU = L(2)
DIFF_LIU_ANGRY = L(4)


def shot(page, name):
    if OUT:
        page.screenshot(path=str(OUT / name))


SETUP_JS = r'''async (LONG) => {
  const L = (i) => LONG.slice(0, 29) + '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥'[i % 30];
  window.__LT = { LONG, L };
  await MW.replaceProject(() => MW.api.sample());
  const d = MW.S.doc;
  d.meta.name = LONG;
  d.meta.describe = (LONG + '，').repeat(2);
  const charMap = [['KP', L(0)], ['老管家', L(1)], ['柳在宽', L(2)], ['崔允', L(3)]];
  const diffMap = { '柳在宽': [['生气', L(4)], ['释然', L(5)]], '崔允': [['冷淡', L(6)], ['思考', L(7)], ['开心', L(8)], ['害怕', L(9)]] };
  const cmap = new Map(charMap), dmap = new Map();
  for (const [name, arr] of Object.entries(diffMap)) for (const [a, b] of arr) dmap.set(name + '\u0001' + a, b);
  // 角色表 TSV：Name / Subtype 两列改长文本
  const rows = String(d.chars || '').split('\n').map((line) => line.split('\t'));
  if (rows.length) {
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (r.length < 3) continue;
      const oldName = (r[0] || '').trim(), oldDiff = (r[1] || 'default').trim();
      const newName = cmap.get(oldName) || oldName;
      const newDiff = dmap.get(oldName + '\u0001' + oldDiff) || oldDiff;
      r[0] = newName; r[1] = newDiff;
    }
  }
  d.chars = rows.map((r) => r.join('\t')).join('\n');
  // 剧本：角色/差分引用改长文本，并新增 30 字长剧集与长台词
  let rgl = String(d.rgl || '');
  for (const [name, arr] of Object.entries(diffMap)) for (const [a, b] of arr) rgl = rgl.split('.' + a + ']').join('.' + b + ']');
  for (const [a, b] of charMap) rgl = rgl.split('[' + a + ']').join('[' + b + ']');
  rgl += '\n#s ' + L(28) + '\n<background>:' + L(22) + '\n[' + L(0) + ']:' + LONG + '，' + LONG + '。\n';
  d.rgl = rgl;
  // 各类型 30 字媒体名 + 一个 30 字缺失长文件名素材（验证长路径展示与加载失败不破布局）
  d.media = String(d.media || '') + '\n' + [
    `${L(21)} = Animation(filepath='assets/portraits/liu-normal.png',pos=(438,1080),height=1010,scale=1.0,anchor='bottom')`,
    `${L(22)} = Background(filepath='bg:street',pos=(0,0),label='${LONG}')`,
    `${L(23)} = Text(fontsize=32,line_limit=20,color=(20,20,20,255))`,
    `${L(24)} = Audio(filepath='sfx:door')`,
    `${L(25)} = BGM(filepath='bgm:snow',volume=0.5)`,
    `${L(26)} = Bubble(pos=(96,690),size=(820,318),font_size=34,line_limit=18,shape='round',tail='left',fill='#F6F0E2',text_color='#211D18',name_plate='true')`,
    `${L(27)} = Animation(filepath='assets/portraits/cui-normal.png',pos=(1500,1080),height=1010,scale=1.0,anchor='bottom')`,
    `${L(29)} = Animation(filepath='assets/portraits/${LONG}.png',pos=(500,200),scale=1)`,
  ].join('\n');
  // 立绘映射 / 覆盖键同步改长文本
  const pk = {};
  for (const [k, v] of Object.entries(d.portraits || {})) {
    const nk = cmap.get(k) || k;
    pk[nk] = {};
    for (const [sub, path] of Object.entries(v || {})) pk[nk][dmap.get(k + '\u0001' + sub) || sub] = path;
  }
  d.portraits = pk;
  if (d.overrides && d.overrides.lines) {
    const lines = {};
    for (const [k, v] of Object.entries(d.overrides.lines)) lines[k] = v;
    d.overrides.lines = lines;
  }
  await MW.compileNow();
  await MW.setMode('normal');
  await MWEcho.reload();
  MWEcho.open({ id: 'media-Animation', kind: 'media', type: 'Animation' });
  MWEcho.open({ id: 'char-' + L(2), kind: 'char', name: L(2) });
}'''

# 通用布局体检：只在当前可见的工作区根内找问题
LAYOUT_JS = r'''(rootSel) => {
  const root = document.querySelector(rootSel) || document.body;
  const vis = (e) => {
    if (!e || !e.isConnected) return false;
    const det = e.closest('details:not([open])');
    if (det && !e.closest('summary')) return false; // 折叠面板里的菜单内容浏览器不绘制
    let n = e;
    while (n && n !== document.documentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || s.contentVisibility === 'hidden' || parseFloat(s.opacity) === 0) return false;
      if (n.hidden) return false;
      if (s.display !== 'contents') {
        const r = n.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
      }
      n = n.parentElement;
    }
    return true;
  };
  const inScroll = (e, root) => {
    let p = e.parentElement;
    while (p && p !== root) {
      const s = getComputedStyle(p);
      if (/auto|scroll/.test(s.overflow + s.overflowX + s.overflowY) && p.scrollWidth > p.clientWidth + 1) return true;
      if (/auto|scroll/.test(s.overflow + s.overflowY) && p.scrollHeight > p.clientHeight + 1) return true;
      p = p.parentElement;
    }
    return false;
  };
  const out = { clipBad: [], tinyBtn: [], clippedBtn: [], coveredBtn: [], overlap: [] };
  // 1) 单行文本被裁断但既没 ellipsis 也没 title 提示
  for (const e of root.querySelectorAll('*')) {
    if (!vis(e)) continue;
    const direct = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    if (!direct) continue;
    const s = getComputedStyle(e);
    const clipX = e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(s.overflowX);
    if (!clipX) continue;
    const ell = s.textOverflow === 'ellipsis' && /nowrap/.test(s.whiteSpace);
    const tip = e.getAttribute('title') || e.closest('[title]')?.getAttribute('title') || '';
    if (!ell && !tip && !inScroll(e, root)) {
      out.clipBad.push({ tag: e.tagName, cls: String(e.className).slice(0, 60), txt: direct.slice(0, 28), cw: e.clientWidth, sw: e.scrollWidth });
    }
  }
  // 2) 可见按钮/页签：过小、被非滚动裁剪容器切掉、中心被遮挡
  const clipAnc = (e) => {
    let p = e.parentElement;
    while (p && p !== document.body) {
      const s = getComputedStyle(p);
      const pr = p.getBoundingClientRect();
      if (s.display === 'contents' || pr.width < 2 || pr.height < 2) { p = p.parentElement; continue; } // 隐藏/零尺寸祖先不裁剪
      const ox = s.overflowX, oy = s.overflowY;
      if (/auto|scroll/.test(ox + oy) && (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1)) return null; // 可滚动容器内的超出属于正常滚动
      if (/hidden|clip/.test(ox) || /hidden|clip/.test(oy)) return p;
      p = p.parentElement;
    }
    return null;
  };
  const btns = [...root.querySelectorAll('button, [role="button"], .en-tab')].filter(vis);
  for (const b of btns) {
    const r = b.getBoundingClientRect();
    const label = (b.innerText || b.getAttribute('aria-label') || b.title || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!/resizer|splitter/i.test(String(b.className)) && (r.width < 10 || r.height < 10)) out.tinyBtn.push({ cls: String(b.className).slice(0, 50), label, w: Math.round(r.width), h: Math.round(r.height) });
    const pa = clipAnc(b);
    if (pa) {
      const pr = pa.getBoundingClientRect();
      // 只查横向被裁剪：纵向在滚动/同步滚动槽内被视口裁掉属于正常滚动
      if (r.right > pr.right + 2 || r.left < pr.left - 2) {
        out.clippedBtn.push({ tag: b.tagName, id: b.id, html: b.outerHTML.slice(0, 110), cls: String(b.className).slice(0, 50), label, r: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], pa: String(pa.className).slice(0, 40), pr: [Math.round(pr.left), Math.round(pr.top), Math.round(pr.right), Math.round(pr.bottom)] });
      }
    }
    // 中心点必须能点到自己（排除被别的元素压住）
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx > 1 && cy > 1 && cx < innerWidth - 1 && cy < innerHeight - 1) {
      const hit = document.elementFromPoint(cx, cy);
      if (hit && !b.contains(hit) && hit !== b && !hit.closest('.en-tab')?.contains(b)) {
        // 允许浮层/弹窗覆盖：仅当遮挡元素不是固定浮层时报告
        const cover = hit.closest('.modal, dialog, .en-menu, .ctx-menu, [data-modal-overlay], .dlg, .mask');
        if (!cover && !inScroll(b, root) && !/trk-eye|trk-lock|resizer|splitter/.test(String(b.className))) out.coveredBtn.push({ tag: b.tagName, id: b.id, html: b.outerHTML.slice(0, 110), cls: String(b.className).slice(0, 50), label, cover: (hit.className || hit.tagName).toString().slice(0, 50) });
      }
    }
  }
  // 3) 同组按钮互相重叠（工具栏、角色差分芯片、快捷素材、页签）
  for (const box of root.querySelectorAll('.cast-vars, .en-tabbar, .en-toolbar, .cr-source-chips, .avg-tree')) {
    const kids = [...box.children].filter(vis);
    for (let i = 0; i < kids.length; i++) {
      for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect(), c = kids[j].getBoundingClientRect();
        const ox = Math.min(a.right, c.right) - Math.max(a.left, c.left);
        const oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
        if (ox > 3 && oy > 3) {
          const area = ox * oy, small = Math.min(a.width * a.height, c.width * c.height);
          if (area > small * 0.25) out.overlap.push({ box: String(box.className).slice(0, 40), a: (kids[i].innerText || '').trim().slice(0, 18), b: (kids[j].innerText || '').trim().slice(0, 18), ox: Math.round(ox), oy: Math.round(oy) });
        }
      }
    }
  }
  for (const k of Object.keys(out)) {
    const seen = new Set();
    out[k] = out[k].filter((x) => { const s = JSON.stringify(x); if (seen.has(s)) return false; seen.add(s); return true; }).slice(0, 12);
  }
  return out;
}'''


def assert_layout(page, root_sel, tag, allow_covered=()):
    rep = page.evaluate(LAYOUT_JS, root_sel)
    errs = []
    for k in ('clipBad', 'tinyBtn', 'clippedBtn', 'overlap'):
        if rep[k]:
            errs.append(f'{tag} {k}: {json.dumps(rep[k], ensure_ascii=False)}')
    covered = [c for c in rep['coveredBtn'] if c['label'] not in allow_covered]
    if covered:
        errs.append(f'{tag} coveredBtn: {json.dumps(covered, ensure_ascii=False)}')
    if errs:
        raise AssertionError('\n'.join(errs))
    return rep


def ellipsis_ok(page, sel, expect_title=None):
    """元素必须以单行省略方式显示（scrollWidth 超出时），并带完整 title 提示。"""
    info = page.evaluate('''(sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const lineH = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.4;
      return {
        text: el.textContent.trim(), title: el.getAttribute('title') || el.closest('[title]')?.getAttribute('title') || '',
        overflow: s.overflow + '/' + s.overflowX + '/' + s.overflowY, white: s.whiteSpace, to: s.textOverflow,
        sw: el.scrollWidth, cw: el.clientWidth, h: Math.round(r.height), lineH: Math.round(lineH),
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]
      };
    }''', sel)
    assert info, f'未找到元素 {sel}'
    assert 'ellipsis' in info['to'], (sel, info)
    assert info['white'] in ('nowrap', 'pre'), (sel, info)
    assert 'hidden' in info['overflow'] or 'clip' in info['overflow'], (sel, info)
    assert info['h'] <= info['lineH'] + 4, (sel, '出现换行/高度撑开', info)
    if info['sw'] > info['cw'] + 1:
        assert info['title'] and (info['title'] == info['text'] or info['text'] in info['title']), (sel, '缺少完整 title 提示', info)
    if expect_title:
        assert expect_title in info['title'], (sel, expect_title, info)
    return info


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=normal&shot=longtext'
    with tempfile.TemporaryDirectory(prefix='longtext-', dir=TMP) as projects:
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
                page.set_default_timeout(12000)
                page.goto(url, wait_until='networkidle')
                page.wait_for_function("() => window.MW && MW.S && MW.S.doc && typeof MW.replaceProject === 'function'")
                page.evaluate(SETUP_JS, LONG)
                page.wait_for_function("() => !MW.S.ui.compileBusy", timeout=15000)
                page.wait_for_selector('#echoNormal .en-card')

                # ---------- 1. 普通模式 · 角色页（激活页签） ----------
                # 左上工程名横幅：长工程名单行省略 + title 全名
                bn = ellipsis_ok(page, '#echoNormal .en-banner .bn-name', PROJECT_NAME)
                assert bn['text'] == PROJECT_NAME, bn
                bn_rect = bn['rect']
                banner = page.evaluate("() => { const r = document.querySelector('#echoNormal .en-banner').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; }")
                assert bn_rect[2] <= banner[2] + 1 and bn_rect[0] >= banner[0], (bn_rect, banner)
                print('PASS 普通模式左上工程名 30 字：单行省略且不越出横幅', flush=True)

                # 页签标题（角色-30字）同样单行省略 + 完整 title
                ellipsis_ok(page, '#echoNormal .en-tab.active span')
                tab_tip = page.evaluate("() => document.querySelector('#echoNormal .en-tab.active').getAttribute('title') || ''")
                assert CHAR_LIU in tab_tip, tab_tip

                # 角色列表长名省略 + 悬停 title
                c = page.evaluate('''(name) => {
                  const b = [...document.querySelectorAll('#echoNormal .en-char')].find((x) => x.querySelector('.nm')?.textContent.trim() === name);
                  if (!b) return null;
                  const nm = b.querySelector('.nm'); const s = getComputedStyle(nm); const r = nm.getBoundingClientRect();
                  return { title: b.getAttribute('title') || '', text: nm.textContent, to: s.textOverflow, white: s.whiteSpace, sw: nm.scrollWidth, cw: nm.clientWidth, h: Math.round(r.height), br: b.getBoundingClientRect().toJSON() };
                }''', CHAR_LIU)
                assert c and c['to'] == 'ellipsis' and c['sw'] > c['cw'], c
                assert CHAR_LIU in c['title'], c
                print('PASS 普通模式角色列表 30 字角色名：单行省略 + title 全名', flush=True)

                # 差分卡（长角色.长差分）：标题单行省略 + title 全名
                dc = page.evaluate('''([name, diff]) => {
                  const card = [...document.querySelectorAll('#echoNormal .en-diff-card')].find((x) => (x.querySelector('.en-card-title')?.textContent || '').includes(name + '.' + diff));
                  if (!card) return null;
                  const t = card.querySelector('.en-card-title'); const s = getComputedStyle(t); const r = t.getBoundingClientRect(), cr = card.getBoundingClientRect();
                  return { title: card.getAttribute('title') || '', to: s.textOverflow, white: s.whiteSpace, sw: t.scrollWidth, cw: t.clientWidth, r: r.toJSON(), cr: cr.toJSON(), txt: t.textContent.trim() };
                }''', [CHAR_LIU, DIFF_LIU_ANGRY])
                assert dc and 'ellipsis' in dc['to'] and dc['white'] == 'nowrap', dc
                assert dc['r']['right'] <= dc['cr']['right'] + 1 and dc['r']['bottom'] <= dc['cr']['bottom'] + 1, dc
                assert dc['title'].startswith(CHAR_LIU + '.' + DIFF_LIU_ANGRY), dc
                print('PASS 普通模式角色页差分卡：30 字角色.差分标题单行省略且带全名提示', flush=True)
                shot(page, '长文本-01-普通模式角色页.png')

                # 属性面板「名字」行显示完整 30 字角色名（单行省略 + 复制提示），不撑出面板
                name_val = page.evaluate('''(name) => {
                  const row = [...document.querySelectorAll('#echoNormal .en-props .en-row')].find((r) => r.querySelector('label')?.textContent.trim() === '名字');
                  if (!row) return null;
                  const v = row.querySelector('.val'); const s = getComputedStyle(v);
                  const r = v.getBoundingClientRect(), pr = row.getBoundingClientRect();
                  return { text: v.textContent.trim(), title: v.getAttribute('title') || '', to: s.textOverflow, white: s.whiteSpace, h: Math.round(r.height), inside: r.right <= pr.right + 1 && r.bottom <= pr.bottom + 2 };
                }''', CHAR_LIU)
                assert name_val and name_val['text'] == CHAR_LIU, name_val
                assert name_val['to'] == 'ellipsis' and name_val['white'] == 'nowrap' and name_val['h'] <= 26, name_val
                assert CHAR_LIU in name_val['title'] and name_val['inside'], name_val
                assert_layout(page, '#echoNormal', '普通模式角色页')
                assert not errors, errors[:3]

                # ---------- 2. 普通模式 · 媒体页（含各类型长名卡片） ----------
                page.evaluate("() => MWEcho.open({id:'media-Animation', kind:'media', type:'Animation'})")
                page.wait_for_selector('#echoNormal .en-card')
                page.wait_for_timeout(250)
                # 长媒体卡片：标题单行省略 + 卡片 title 全名（图片缩略图不遮住标题栏）
                cards = page.evaluate('''(names) => {
                  const out = {};
                  for (const fn of ['querySelector']) {}
                  for (const n of names) {
                    const card = [...document.querySelectorAll('#echoNormal .en-card')].find((x) => (x.getAttribute('title') || '').includes(n));
                    if (!card) { out[n] = null; continue; }
                    const t = card.querySelector('.en-card-title'); const s = getComputedStyle(t);
                    const r = t.getBoundingClientRect(), cr = card.getBoundingClientRect(), hr = card.querySelector('.head').getBoundingClientRect();
                    out[n] = { title: card.getAttribute('title') || '', txt: t.textContent.trim(), to: s.textOverflow, white: s.whiteSpace, sw: t.scrollWidth, cw: t.clientWidth, h: Math.round(hr.height), tr: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], cr: [Math.round(cr.left), Math.round(cr.top), Math.round(cr.right), Math.round(cr.bottom)] };
                  }
                  return out;
                }''', [MEDIA_ANIM, MEDIA_MISSING])
                for n, info in cards.items():
                    assert info, f'找不到长名媒体卡片 {n}'
                    assert n in info['title'] and info['txt'] == n, info
                    assert 'ellipsis' in info['to'] and info['white'] == 'nowrap', info
                    assert info['sw'] > info['cw'], info
                    assert info['h'] <= 32, info
                    assert info['tr'][2] <= info['cr'][2] + 1 and info['tr'][3] <= info['cr'][3] + 1, info
                print('PASS 普通模式媒体卡片 30 字媒体名：标题单行省略 + 卡片 title 全名 + 不溢出卡片', flush=True)

                # 长路径媒体属性：路径输入框与「选择/输入」按钮正常显示
                page.evaluate("(n) => { const card = [...document.querySelectorAll('#echoNormal .en-card')].find((x) => (x.getAttribute('title') || '').includes(n)); card.click(); }", MEDIA_MISSING)
                page.wait_for_timeout(250)
                long_path = f'assets/portraits/{LONG}.png'
                prop = page.evaluate('''(p) => {
                  const rows = [...document.querySelectorAll('#echoNormal .en-props .en-row')];
                  const row = rows.find((r) => r.querySelector('label')?.textContent.trim() === '图片路径');
                  if (!row) return null;
                  const v = row.querySelector('.val'); const s = getComputedStyle(v);
                  const r = v.getBoundingClientRect(), pr = row.getBoundingClientRect();
                  return { text: v.textContent.trim(), title: v.getAttribute('title') || '', to: s.textOverflow, white: s.whiteSpace, h: Math.round(r.height), inside: r.right <= pr.right + 1 && r.bottom <= pr.bottom + 2 };
                }''', long_path)
                assert prop and prop['text'] == long_path, prop
                assert prop['to'] == 'ellipsis' and prop['white'] == 'nowrap' and prop['h'] <= 26, prop
                assert long_path in prop['title'] and prop['inside'], prop
                assert_layout(page, '#echoNormal', '普通模式媒体页')
                shot(page, '长文本-02-普通模式媒体页.png')

                # 其它媒体页签（背景/文字/气泡/音频）逐一切换：长名卡片单行省略 + 布局/按钮正常
                for typ, shot_name, expect in (
                    ('Background', '长文本-03-普通模式背景页.png', [MEDIA_BG]),
                    ('Text', '长文本-04-普通模式文字页.png', [MEDIA_TEXT]),
                    ('Bubble', '长文本-05-普通模式气泡页.png', [MEDIA_BUBBLE]),
                    ('Audio', '长文本-06-普通模式音频页.png', [MEDIA_AUDIO, MEDIA_BGM]),
                ):
                    page.evaluate("(t) => MWEcho.open({id:'media-' + t, kind:'media', type:t})", typ)
                    page.wait_for_timeout(200)
                    assert page.locator('#echoNormal .en-card').count() >= 1
                    got = page.evaluate('''(names) => names.map((n) => {
                      const card = [...document.querySelectorAll('#echoNormal .en-card')].find((c) => c.getAttribute('title') === n);
                      if (!card) return null;
                      const t = card.querySelector('.en-card-title'); const cs = getComputedStyle(t);
                      return { txt: t.textContent.trim(), to: cs.textOverflow, white: cs.whiteSpace };
                    })''', expect)
                    for n, g in zip(expect, got):
                        assert g and g['txt'] == n and g['to'] == 'ellipsis' and g['white'] == 'nowrap', (typ, n, g)
                    assert_layout(page, '#echoNormal', '普通模式' + typ + '页')
                    shot(page, shot_name)
                print('PASS 普通模式背景/文字/气泡/音频页：长文本下按钮与文本框不溢出不错位', flush=True)

                # 通用布局：可见按钮都能点、无相互重叠
                # ---------- 3. 专业模式 ----------
                page.evaluate("async () => { await MW.setMode('pro'); await MW.compileNow(); }")
                page.wait_for_selector('#scriptList .srow')
                page.wait_for_timeout(350)
                pro = page.evaluate('''(name) => {
                  const card = document.querySelector(`.cast-card[data-char="${CSS.escape(name)}"]`);
                  if (!card) return null;
                  const nm = card.querySelector('.cast-name-text');
                  const s = getComputedStyle(nm);
                  const chips = [...card.querySelectorAll('.cast-vars .var-dot')].map((c) => { const r = c.getBoundingClientRect(), cs = getComputedStyle(c); return { txt: c.textContent.trim(), to: cs.textOverflow, white: cs.whiteSpace, h: Math.round(r.height), w: Math.round(r.width), title: c.getAttribute('title') || '' }; });
                  return { cardTitle: card.getAttribute('title') || '', name: nm.textContent.trim(), nameTo: s.textOverflow, nameWhite: s.whiteSpace, nameSw: nm.scrollWidth, nameCw: nm.clientWidth, chips };
                }''', CHAR_LIU)
                assert pro, '找不到长名角色 CAST 卡'
                assert pro['cardTitle'] == CHAR_LIU and pro['name'] == CHAR_LIU, pro
                assert pro['nameTo'] == 'ellipsis' and pro['nameWhite'] == 'nowrap' and pro['nameSw'] > pro['nameCw'], pro
                assert pro['chips'], 'CAST 差分芯片为空'
                for ch in pro['chips']:
                    assert ch['to'] == 'ellipsis' and ch['white'] == 'nowrap', ch
                    assert ch['h'] <= 26, ('差分芯片被撑成多行', ch)
                    if ch['txt'] and len(ch['txt']) >= 20:
                        assert ch['title'] == ch['txt'], ('差分芯片缺少完整 title', ch)
                print('PASS 专业模式 CAST 角色卡：30 字角色名/差分芯片单行省略、不换行不重叠', flush=True)

                # 检查器标题（工程名/片段名/选中句标签）同样是单行省略 + title 全名
                insp = ellipsis_ok(page, '#inspTitle')
                assert insp['title'] == insp['text'], insp
                # 素材库背景卡长名
                page.evaluate("() => { const b = document.querySelector('#libTabs [data-tab=\"scene\"]'); b?.click(); }")
                page.wait_for_timeout(250)
                scene = page.evaluate('''(name) => {
                  const card = [...document.querySelectorAll('.asset-card')].find((x) => x.getAttribute('title') === name);
                  if (!card) return null;
                  const n = card.querySelector('.meta .n'); const s = getComputedStyle(n);
                  return { to: s.textOverflow, white: s.whiteSpace, sw: n.scrollWidth, cw: n.clientWidth };
                }''', MEDIA_BG)
                if scene:
                    assert scene['to'] == 'ellipsis' and scene['white'] == 'nowrap', scene
                assert_layout(page, '.workspace:not([hidden]), #proRoot, body', '专业模式')
                shot(page, '长文本-07-专业模式素材库.png')
                print('PASS 专业模式检查器标题/剧本列表：长文本按钮与标题正常显示', flush=True)

                # ---------- 4. AVG 模式 ----------
                page.evaluate("async () => { await MW.setMode('avg'); }")
                page.wait_for_timeout(450)
                avg = page.evaluate('''(name) => {
                  const items = [...document.querySelectorAll('#avgTree .avg-item')];
                  // 优先找 30 字剧集/片段（章节 b 或片段标题均可）
                  let row = items.find((x) => x.querySelector('.avg-ch, b')?.textContent.trim() === name) || items.find((x) => (x.querySelector('.avg-fr-title')?.textContent || '').trim().startsWith('测试文本'));
                  if (!row) return null;
                  const el = row.querySelector('.avg-fr-title') || row.querySelector('b');
                  const s = el ? getComputedStyle(el) : null;
                  const r = el ? el.getBoundingClientRect() : row.getBoundingClientRect();
                  const rr = row.getBoundingClientRect();
                  const sub = row.querySelector('.sub');
                  const sr = sub ? sub.getBoundingClientRect() : null;
                  return { txt: (el?.textContent || '').trim(), to: s?.textOverflow, white: s?.whiteSpace, sw: el?.scrollWidth || 0, cw: el?.clientWidth || 0, h: Math.round(r.height), rowH: Math.round(rr.height), title: row.getAttribute('title') || '', sub: sr ? [Math.round(sr.left), Math.round(sr.right)] : null, row: [Math.round(rr.left), Math.round(rr.right)] };
                }''', EPISODE)
                assert avg and len(avg['txt']) >= 20, ('AVG 左侧树找不到 30 字剧集/片段', avg)
                assert avg['to'] == 'ellipsis' and avg['white'] == 'nowrap', avg
                assert avg['h'] <= 22 and avg['rowH'] <= 30, ('AVG 片段行被长文本撑高', avg)
                assert avg['txt'] in avg['title'], avg
                if avg['sub'] and avg['row']:
                    assert avg['sub'][1] <= avg['row'][1] + 1, ('AVG 片段行右侧计数被挤出', avg)
                assert_layout(page, '#avgStudio', 'AVG 模式')
                shot(page, '长文本-08-AVG模式.png')
                print('PASS AVG 模式左侧剧本树：30 字片段名单行省略，右侧条数不被挤出', flush=True)

                # ---------- 5. 演出台 ----------
                page.evaluate("async () => { await MW.setMode('stage'); }")
                page.wait_for_timeout(550)
                stage = page.evaluate('''(name) => {
                  const chip = [...document.querySelectorAll('#cmRack .cr-src-chip')].find((x) => (x.textContent || '').includes(name.slice(0, 12)));
                  if (!chip) return null;
                  const s = getComputedStyle(chip), r = chip.getBoundingClientRect();
                  const box = chip.closest('.cr-source-palette')?.getBoundingClientRect() || null;
                  return { txt: chip.textContent.trim(), to: s.textOverflow, white: s.whiteSpace, h: Math.round(r.height), title: chip.getAttribute('title') || '', inside: box ? (r.right <= box.right + 1 && r.left >= box.left - 1) : null, sw: chip.scrollWidth, cw: chip.clientWidth };
                }''', MEDIA_BG)
                if stage:
                    assert stage['to'] == 'ellipsis' and stage['white'] == 'nowrap' and stage['h'] <= 28, stage
                    assert stage['inside'] is not False, stage
                    assert MEDIA_BG in stage['title'], stage
                assert_layout(page, '#composer', '演出台')
                shot(page, '长文本-09-演出台.png')
                print('PASS 演出台：30 字素材名芯片单行省略、不越出面板', flush=True)

                # ---------- 6. 设置弹窗 ----------
                page.evaluate("async () => { await MW.setMode('normal'); }")
                page.wait_for_timeout(300)
                ell2 = page.evaluate("() => { const b = document.querySelector('#echoNormal [data-act=settings]'); if (b) b.click(); return !!b; }")
                assert ell2, '未找到项目设置按钮'
                page.wait_for_timeout(350)
                dlg = page.evaluate('''() => {
                  const head = document.querySelector('.attr-head, .en-dlg-head, .dlg-head');
                  if (!head) return null;
                  const s = getComputedStyle(head), r = head.getBoundingClientRect();
                  const host = head.closest('.attr-modal, .en-dlg, .modal, dialog') || head.parentElement;
                  const hr = host.getBoundingClientRect();
                  return { txt: head.textContent.trim().slice(0, 50), inside: r.right <= hr.right + 1 && r.bottom <= hr.bottom + 1, w: Math.round(r.width), h: Math.round(r.height) };
                }''')
                assert dlg and dlg['inside'], dlg
                pm = page.evaluate('''(name) => {
                  const inp = [...document.querySelectorAll('input')].find((i) => i.value === name);
                  return inp ? { w: Math.round(inp.getBoundingClientRect().width), ok: true } : null;
                }''', PROJECT_NAME)
                assert pm and pm['ok'] and pm['w'] > 80, pm
                shot(page, '长文本-10-项目设置弹窗.png')
                page.evaluate("() => document.querySelector('.en-dlg .attr-mask')?.click()")
                page.wait_for_function("() => !document.querySelector('.en-dlg')")
                page.wait_for_timeout(150)
                print('PASS 项目设置弹窗：30 字工程名/描述不撑破面板', flush=True)

                # ---------- 7. 窄窗口（1280×800）复核主要界面 ----------
                page.set_viewport_size({'width': 1280, 'height': 800})
                page.evaluate("() => MWEcho.open({id:'media-Animation', kind:'media', type:'Animation'})")
                page.wait_for_timeout(300)
                assert_layout(page, '#echoNormal', '窄窗普通模式媒体页', allow_covered=('项目设置',))
                bn2 = ellipsis_ok(page, '#echoNormal .en-banner .bn-name', PROJECT_NAME)
                assert bn2['h'] <= bn2['lineH'] + 4, bn2
                page.evaluate("async () => { await MW.setMode('pro'); await MW.compileNow(); }")
                page.wait_for_timeout(400)
                shot(page, '长文本-11-窄窗专业模式.png')
                assert_layout(page, 'body', '窄窗专业模式')
                assert not errors, errors[:4]
                print('PASS 长文本 UI 回归全部通过（含 1280×800 窄窗）', flush=True)
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()


if __name__ == '__main__':
    run()
