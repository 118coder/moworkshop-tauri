"""素材库类型标识回归：角色与媒体卡片显示类型徽章，便于区分素材种类。

覆盖：
1. 普通模式 · 立绘页：Spine立绘 / 普通立绘 / 简易精灵立绘 徽章，30 字长媒体名时标题省略、徽章完整；
2. 普通模式 · 音频页：背景音乐 / 音效 徽章；
3. 普通模式 · 背景/字体/气泡页：背景 / 字体 / 气泡 徽章；
4. 专业模式 · 角色 CAST 卡：Spine立绘 / 简易精灵立绘 / 普通立绘 徽章（旁白不显示）；
5. 徽章始终在卡片标题条内、不溢出、不换行、不遮挡标题，带「素材类型：…」悬停提示。
"""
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


def L(i):
    return LONG[:29] + '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥'[i % 30]


SPINE_NAME = L(0)
ANIM_NAME = L(1)
SPRITE_NAME = L(2)
BG_NAME = L(3)
SFX_NAME = L(4)
BGM_NAME = L(5)
TEXT_NAME = L(6)
BUBBLE_NAME = L(7)

SPINE_CHAR = 'Spine角色'
SPRITE_CHAR = '简易角色'
ANIM_CHAR = '普通角色'


def shot(page, name):
    if OUT:
        page.screenshot(path=str(OUT / name))


def card_kind(page, name):
    """读取普通模式一张媒体卡片的类型徽章与布局状态。"""
    return page.evaluate('''(name) => {
      const card = [...document.querySelectorAll('#echoNormal .en-card')].find((c) => c.querySelector('.en-card-title')?.textContent === name);
      if (!card) return null;
      const tag = card.querySelector('.en-card-type');
      const title = card.querySelector('.en-card-title');
      const head = card.querySelector('.en-card-head');
      if (!tag || !title || !head) return { name, missing: true, html: card.outerHTML.slice(0, 300) };
      const tr = tag.getBoundingClientRect(), cr = card.getBoundingClientRect(), hr = head.getBoundingClientRect(), nr = title.getBoundingClientRect();
      const ts = getComputedStyle(tag), ns = getComputedStyle(title);
      return {
        name,
        kind: tag.textContent.trim(),
        tip: tag.getAttribute('title') || '',
        cls: tag.className,
        insideCard: tr.left >= cr.left - 1 && tr.right <= cr.right + 1 && tr.top >= cr.top - 1 && tr.bottom <= cr.bottom + 1,
        insideHead: tr.left >= hr.left - 1 && tr.right <= hr.right + 1 && tr.top >= hr.top - 1 && tr.bottom <= hr.bottom + 1,
        notClipped: tag.scrollWidth <= tag.clientWidth + 1 && tag.scrollHeight <= tag.clientHeight + 1,
        noWrap: ts.whiteSpace === 'nowrap',
        headH: Math.round(hr.height),
        tagW: Math.round(tr.width),
        tagH: Math.round(tr.height),
        titleEllipsis: ns.textOverflow === 'ellipsis' && ns.whiteSpace === 'nowrap',
        titleClipped: title.scrollWidth > title.clientWidth + 1,
        titleText: title.textContent,
        noOverlap: nr.right <= tr.left + 1,
      };
    }''', name)


def assert_card(page, name, expect_kind, long=True):
    info = card_kind(page, name)
    assert info and not info.get('missing'), (name, info)
    assert info['kind'] == expect_kind, (name, expect_kind, info)
    assert info['tip'] == '素材类型：' + expect_kind, (name, info)
    assert info['insideCard'] and info['insideHead'], (name, '徽章超出卡片/标题条', info)
    assert info['notClipped'] and info['noWrap'], (name, '徽章被裁切或换行', info)
    assert info['headH'] <= 30 and info['tagH'] <= info['headH'] - 2, (name, '徽章超出标题条高度', info)
    assert info['titleEllipsis'], (name, '标题未单行省略', info)
    if long:
        assert info['titleClipped'] and info['titleText'] == name, (name, '长标题应省略显示', info)
    else:
        assert info['titleText'] == name, info
    assert info['noOverlap'], (name, '徽章与标题重叠', info)


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=normal&shot=mediakind'
    with tempfile.TemporaryDirectory(prefix='mediakind-', dir=TMP) as projects:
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
                page.evaluate('''async (names) => {
                  const [spineName, animName, spriteName, bgName, sfxName, bgmName, textName, bubbleName] = names;
                  await MW.replaceProject(() => MW.api.sample());
                  const d = MW.S.doc;
                  d.media += "\\n" + [
                    `${spineName} = Animation(filepath='assets/portraits/mwspine_0123456789ab_1_test.png',pos=(0,0),scale=1)`,
                    `${animName} = Animation(filepath='assets/portraits/liu-normal.png',pos=(0,0),scale=1)`,
                    `${spriteName} = Sprite(filepath='assets/portraits/cui-normal.png',pos=(0,0),scale=1)`,
                    `${bgName} = Background(filepath='bg:street',pos=(0,0))`,
                    `${sfxName} = Audio(filepath='sfx:door')`,
                    `${bgmName} = BGM(filepath='bgm:snow',volume=0.5)`,
                    `${textName} = Text(fontsize=32,line_limit=20,color=(20,20,20,255))`,
                    `${bubbleName} = Bubble(pos=(96,690),size=(820,318),font_size=34,line_limit=18,shape='round')`,
                  ].join("\\n");
                  d.chars += `\\nSpine角色\\tdefault\\t${spineName}\\tNA\\tNA\\t200\\t0\\tSpine角色\\tNA`
                    + `\\n简易角色\\tdefault\\t${spriteName}\\tNA\\tNA\\t200\\t0\\t简易角色\\tNA`
                    + `\\n普通角色\\tdefault\\t${animName}\\tNA\\tNA\\t200\\t0\\t普通角色\\tNA`;
                  await MW.compileNow();
                  await MW.setMode('normal');
                  await MWEcho.reload();
                }''', [SPINE_NAME, ANIM_NAME, SPRITE_NAME, BG_NAME, SFX_NAME, BGM_NAME, TEXT_NAME, BUBBLE_NAME])
                page.wait_for_function("() => !MW.S.ui.compileBusy", timeout=15000)
                page.wait_for_selector('#echoNormal .en-card')
                page.wait_for_timeout(250)

                # ---------- 1. 普通模式 · 立绘页 ----------
                page.evaluate("() => MWEcho.open({id:'media-Animation', kind:'media', type:'Animation'})")
                page.wait_for_selector('#echoNormal .en-card')
                page.wait_for_timeout(250)
                assert_card(page, SPINE_NAME, 'Spine立绘')
                assert_card(page, ANIM_NAME, '普通立绘')
                assert_card(page, SPRITE_NAME, '简易精灵立绘')
                # 示例工程里原有立绘同样带「普通立绘」徽章
                assert_card(page, 'liu', '普通立绘', long=False)
                assert_card(page, 'cui', '普通立绘', long=False)
                assert page.locator('#echoNormal .en-card .en-card-type').count() >= 8
                shot(page, '类型标识-01-普通模式立绘页.png')
                print('PASS 普通模式立绘页：Spine立绘 / 普通立绘 / 简易精灵立绘 徽章正确且不挤标题', flush=True)

                # ---------- 2. 普通模式 · 音频页 ----------
                page.evaluate("() => MWEcho.open({id:'media-Audio', kind:'media', type:'Audio'})")
                page.wait_for_selector('#echoNormal .en-card')
                page.wait_for_timeout(250)
                assert_card(page, BGM_NAME, '背景音乐')
                assert_card(page, SFX_NAME, '音效')
                assert_card(page, '音乐_雪夜', '背景音乐', long=False)
                assert_card(page, '音效_门', '音效', long=False)
                shot(page, '类型标识-02-普通模式音频页.png')
                print('PASS 普通模式音频页：背景音乐 / 音效 徽章正确', flush=True)

                # ---------- 3. 普通模式 · 背景 / 字体 / 气泡页 ----------
                for tid, name, expect, label in (
                    ('media-Background', BG_NAME, '背景', '背景页'),
                    ('media-Text', TEXT_NAME, '字体', '字体页'),
                    ('media-Bubble', BUBBLE_NAME, '气泡', '气泡页'),
                ):
                    page.evaluate("(id) => MWEcho.open({id, kind:'media', type: id.slice(6)})", tid)
                    page.wait_for_selector('#echoNormal .en-card')
                    page.wait_for_timeout(200)
                    assert_card(page, name, expect)
                    print(f'PASS 普通模式{label}：{expect} 徽章正确', flush=True)
                shot(page, '类型标识-03-普通模式气泡页.png')

                # ---------- 4. 专业模式 · 角色 CAST 卡 ----------
                page.evaluate("async () => { await MW.setMode('pro'); }")
                page.wait_for_selector('#libBody .cast-card')
                page.wait_for_timeout(250)
                cards = page.evaluate('''() => [...document.querySelectorAll('#libBody .cast-card')].map((c) => {
                  const name = c.querySelector('.cast-name-text')?.textContent || '';
                  const meta = c.querySelector('.cast-meta');
                  const r = meta.getBoundingClientRect(), cr = c.getBoundingClientRect();
                  const cs = getComputedStyle(meta);
                  return {
                    name, kind: meta.textContent.trim(), cls: meta.className, tip: meta.getAttribute('title') || '',
                    data: meta.dataset.castKind || '', inside: r.left >= cr.left - 1 && r.right <= cr.right + 1,
                    notClipped: meta.scrollWidth <= meta.clientWidth + 1 && cs.whiteSpace === 'nowrap',
                  };
                })''')
                by_name = {c['name']: c for c in cards}
                for cname, expect in ((SPINE_CHAR, 'Spine立绘'), (SPRITE_CHAR, '简易精灵立绘'), (ANIM_CHAR, '普通立绘')):
                    c = by_name.get(cname)
                    assert c, (cname, cards)
                    assert c['kind'] == expect and c['data'] == expect, (cname, expect, c)
                    assert 'cast-kind' in c['cls'] and c['notClipped'] and c['inside'], (cname, c)
                    assert '立绘类型：' + expect in c['tip'], (cname, c)
                for cname in ('KP', '老管家'):
                    c = by_name.get(cname)
                    assert c and c['kind'] == '旁白 / 无立绘' and c['data'] == '' and 'cast-kind' not in c['cls'], c
                for cname in ('柳在宽', '崔允'):
                    c = by_name.get(cname)
                    assert c and c['kind'] == '普通立绘' and c['data'] == '普通立绘', (cname, c)
                shot(page, '类型标识-04-专业模式CAST.png')
                print('PASS 专业模式 CAST 角色卡：Spine立绘 / 简易精灵立绘 / 普通立绘 徽章正确，旁白不显示徽章', flush=True)

                assert not errors, errors[:5]
                print('素材库类型标识回归全部通过', flush=True)
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()


if __name__ == '__main__':
    run()
