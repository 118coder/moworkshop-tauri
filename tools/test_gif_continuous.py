"""GIF 素材跨句连续播放回归（像 Spine 一样，不因下一句从头播放）。

验证：
1. GIF 立绘按项目全局时间取帧：帧索引 = floor((t - 首次出场帧) / fps / 每帧时长) % 帧数；
2. 切换到下一句（同一角色继续出现）时沿用同一时钟，不会回到第 0 帧；
3. 循环与 6 色帧一一对应（红/绿/蓝/黄/青/紫）；
4. `MW.Features.Stage.createGifFrames().isGif()` 识别 .gif / data URL，不误判静态图。
"""
import base64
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

COLORS = [(230, 30, 30), (30, 200, 30), (30, 60, 230), (230, 220, 30), (30, 220, 220), (200, 30, 220)]
FRAME_MS = 400
# 6 帧纯色 GIF（96×96、每帧 400ms、无限循环），运行时不需要 Pillow。
GIF_B64 = (
    'R0lGODlhYABgAIEAAOYeHgAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQIKAAAACwAAAAAYABgAAAInAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs2jTql3Ltq3bt3Djyp1Lt67du3jz6t3Lt6/fv4ADCx5MuLDhwyQDAgAh+QQIKAAAACwAAAAAYABgAIEeyB4AAAAAAAAAAAAInAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs2jTql3Ltq3bt3Djyp1Lt67du3jz6t3Lt6/fv4ADCx5MuLDhwyQDAgAh+QQIKAAAACwAAAAAYABgAIEePOYAAAAAAAAAAAAInAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs2jTql3Ltq3bt3Djyp1Lt67du3jz6t3Lt6/fv4ADCx5MuLDhwyQDAgAh+QQIKAAAACwAAAAAYABgAIHm3B4AAAAAAAAAAAAInAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs2jTql3Ltq3bt3Djyp1Lt67du3jz6t3Lt6/fv4ADCx5MuLDhwyQDAgAh+QQIKAAAACwAAAAAYABgAIEe3NwAAAAAAAAAAAAInAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs2jTql3Ltq3bt3Djyp1Lt67du3jz6t3Lt6/fv4ADCx5MuLDhwyQDAgAh+QQIKAAAACwAAAAAYABgAIHIHtwAAAAAAAAAAAAInAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh1KtKjRo0iTKl3KtKnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs2jTql3Ltq3bt3Djyp1Lt67du3jz6t3Lt6/fv4ADCx5MuLDhwyQDAgA7'
)


def make_gif(path):
    blob = base64.b64decode(GIF_B64)
    path.write_bytes(blob)
    return 'data:image/gif;base64,' + GIF_B64


def classify(rgb):
    best, best_d = -1, 10 ** 9
    for i, c in enumerate(COLORS):
        d = (rgb[0] - c[0]) ** 2 + (rgb[1] - c[1]) ** 2 + (rgb[2] - c[2]) ** 2
        if d < best_d:
            best, best_d = i, d
    return best, best_d ** 0.5


def run():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    url = f'http://127.0.0.1:{port}/?mode=pro&shot=gifcontinuous'
    with tempfile.TemporaryDirectory(prefix='gifcont-', dir=TMP) as projects:
        data_url = make_gif(Path(projects) / 'blink.gif')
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
                page.set_default_timeout(15000)
                page.goto(url, wait_until='networkidle')
                page.wait_for_selector('#coordsBtn', state='attached')
                # 模块路径识别自检（真实 .gif 文件路径 + data URL）
                kinds = page.evaluate('''() => {
                  const f = MW.Features?.Stage?.createGifFrames ? MW.Features.Stage.createGifFrames({ assetURL: (k) => k }) : null;
                  if (!f) return null;
                  return {gif: f.isGif('D:/proj/assets/a.gif'), upper: f.isGif('assets/B.GIF'), png: f.isGif('assets/a.png'),
                          webp: f.isGif('a.webp'), data: f.isGif('data:image/gif;base64,AAAA'), none: f.isGif('')};
                }''')
                assert kinds == {'gif': True, 'upper': True, 'png': False, 'webp': False, 'data': True, 'none': False}, kinds

                page.evaluate('''async (gif) => {
                  await MW.replaceProject(() => MW.api.sample());
                  const d = MW.S.doc;
                  d.media += "\\nGif立绘 = Animation(filepath='" + gif + "',pos=(438,1080),height=1010,scale=1.0,anchor='bottom')";
                  d.chars += "\\nGif角色\\tdefault\\tGif立绘\\tNA\\tNA\\t200\\t0\\tGif角色\\tNA";
                  if (d.portraits) delete d.portraits['Gif角色'];
                  d.rgl = (d.rgl || '') + "\\n[Gif角色]:GIF第一句测试台词。\\n[Gif角色]:GIF第二句测试台词。\\n[Gif角色]:GIF第三句测试台词。";
                  await MW.compileNow();
                  await MW.setMode('pro');
                }''', data_url)
                page.wait_for_timeout(400)
                res = page.evaluate('''async (colors) => {
                  const segs = MW.S.tl.segments.filter(s => s.dialogue && /GIF第[一二三]句测试台词/.test(s.dialogue.text || ''));
                  if (segs.length < 3) return { error: 'missing GIF segments', n: segs.length };
                  const s0 = segs[0], s1 = segs[1], s2 = segs[2];
                  const first = s0.stmtStart ?? s0.start;
                  const fps = MW.S.tl.fps || 30;
                  const sp0 = s0.scene.sprites.find(x => String(x.portrait).startsWith('data:image/gif'));
                  const key = sp0 && sp0.portrait;
                  const p = MW.Stage.compositeTools.gifWhen(key);
                  if (p) await p;
                  const cv = document.createElement('canvas'); cv.width = 1920; cv.height = 1080;
                  const g = cv.getContext('2d', { willReadFrequently: true });
                  const readColor = (t) => {
                    MW.Stage.renderFrame(cv, t);
                    let best = null;
                    for (const [x, y] of [[438, 400], [438, 520], [438, 640], [438, 760], [400, 560], [476, 560]]) {
                      const d = g.getImageData(x, y, 1, 1).data;
                      const sat = Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]);
                      if (!best || sat > best.sat) best = { sat, rgb: [d[0], d[1], d[2]] };
                    }
                    return best.rgb;
                  };
                  const readings = [];
                  const probe = (t, tag) => {
                    const rgb = readColor(t);
                    readings.push({ tag, t, offset: t - first, rgb });
                  };
                  // 第一句内按 400ms/帧推进
                  for (const off of [0, 6, 11, 12, 23, 24, 36, 48, 60, 72]) probe(first + off, 's0');
                  // 第二句句首前后：连续时钟，不回到红色（帧 0）
                  const rel = s1.start - first;
                  for (const off of [rel - 2, rel, rel + 4, rel + 12, rel + 26]) probe(first + off, 's1');
                  // 第三句继续
                  const rel2 = s2.start - first;
                  probe(first + rel2 + 2, 's2');
                  return { first, s1start: s1.start, s2start: s2.start, s1end: s1.end, fps, keyHead: String(key).slice(0, 22), readings };
                }''', COLORS)
                assert not res.get('error'), res
                fps = res['fps']
                per = FRAME_MS * fps / 1000.0  # 每帧占多少项目帧
                prev_t = None
                for r in res['readings']:
                    idx, dist = classify(r['rgb'])
                    expect = int((r['offset'] / per) // 1) % len(COLORS)
                    assert dist <= 70, ('GIF 立绘颜色异常（可能是占位/未加载）', r, res)
                    assert idx == expect, ('GIF 帧不符合全局时钟', r, 'actual', idx, 'expect', expect, 'per', per)
                    r['idx'] = idx
                by = {}
                for r in res['readings']:
                    by.setdefault(r['tag'], []).append(r)
                s0_idx = [x['idx'] for x in by['s0']]
                assert s0_idx[:4] == [0, 0, 0, 1] and s0_idx[-1] == 0, s0_idx  # 0..11 红，12 绿，72 回到红
                s1_idx = [x['idx'] for x in by['s1']]
                # 第二句开头若从头播会回到红(0)；这里必须延续到第二句所在相位
                rel = res['s1start'] - res['first']
                expect_at_s1 = int((rel / per) // 1) % len(COLORS)
                assert s1_idx[1] == expect_at_s1, ('第二句句首应延续全局时钟', by['s1'], expect_at_s1)
                assert expect_at_s1 != 0, ('测试用例需保证第二句起始本来不是第 0 帧', expect_at_s1)
                assert s1_idx[1] == s1_idx[0] or s1_idx[1] == (s1_idx[0] + 1) % len(COLORS), ('第二句句首帧跳变', by['s1'])
                print('PASS GIF 立绘按全局时钟取帧，第二句/第三句延续进度不从头（%s）' % s0_idx, flush=True)

                # 真实舞台 #stageCanvas 播放路径抽样（非 renderFrame 校样路径）
                ui = page.evaluate('''async () => {
                  const segs = MW.S.tl.segments.filter(s => s.dialogue && /GIF第二句测试台词/.test(s.dialogue.text || ''));
                  const s0 = MW.S.tl.segments.filter(s => s.dialogue && /GIF第一句测试台词/.test(s.dialogue.text || ''))[0];
                  const first = s0.stmtStart ?? s0.start;
                  const t = s0.start + (segs[0].start - first) + 30;
                  MW.S.time = t;
                  const cv = document.querySelector('#stageCanvas');
                  const tmp = document.createElement('canvas'); tmp.width = cv.width; tmp.height = cv.height;
                  const g = tmp.getContext('2d', { willReadFrequently: true });
                  let best = null;
                  for (let attempt = 0; attempt < 20; attempt++) {
                    MW.Stage.invalidate(); MW.Stage.draw(t, true);
                    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                    g.drawImage(cv, 0, 0);
                    const sx = Math.round(438 / 1920 * cv.width), sy = Math.round(560 / 1080 * cv.height);
                    best = null;
                    for (const [dx, dy] of [[0, 0], [0, -40], [0, 40], [-24, 0], [24, 0]]) {
                      const d = g.getImageData(sx + dx, sy + dy, 1, 1).data;
                      const sat = Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]);
                      if (!best || sat > best.sat) best = { sat, rgb: [d[0], d[1], d[2]] };
                    }
                    if (best && best.sat > 110) break;
                  }
                  return { t, offset: t - first, rgb: best.rgb, size: [cv.width, cv.height] };
                }''')
                idx, dist = classify(ui['rgb'])
                expect = int(((ui['offset']) / per) // 1) % len(COLORS)
                assert dist <= 90, ('舞台实际画面未画出 GIF 帧', ui)
                assert idx == expect, ('舞台画面 GIF 帧相位错误', ui, idx, expect)
                print('PASS 舞台 #stageCanvas 实际绘制同样按全局帧取 GIF 帧', flush=True)

                if OUT:
                    page.evaluate('''() => {
                      const segs = MW.S.tl.segments.filter(s => s.dialogue && /GIF第二句测试台词/.test(s.dialogue.text || ''));
                      const t = segs[0].start + 4; MW.S.time = t; MW.Stage.invalidate(); MW.Stage.draw(t, true);
                    }''')
                    page.wait_for_timeout(200)
                    page.screenshot(path=str(OUT / 'GIF跨句-第二句继续播放.png'))
                assert not errors, errors[:3]
                print('GIF 跨句连续播放回归全部通过', flush=True)
                browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()


if __name__ == '__main__':
    run()
