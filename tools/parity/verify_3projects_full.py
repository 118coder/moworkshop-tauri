#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(r"E:\网页小工具\摸工坊")
SERVER_EXE = ROOT / "bin" / "moworkshop-server.exe"
RGPJ_1 = r'"D:\跑团\朝夜之馆 2760367610\工程\朝夜之馆\朝夜之馆.rgpj"'
RGPJ_2 = r'"D:\跑团\无限开拓地带\工程\无限开拓地带 .rgpj"'
RGPJ_3 = r'"D:\跑团\千亿小剧场\千亿小剧场.rgpj"'


def free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def api_post(base, path, body):
    req = Request(
        base + path,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def count_bright_pixels(page, selector, rx0, ry0, rx1, ry1, lum_min=175):
    return page.evaluate(
        """([sel, rx0, ry0, rx1, ry1, lumMin]) => {
            const c = document.querySelector(sel);
            if (!c || !c.width || !c.height) return { error: 'no canvas', count: 0 };
            const x0 = Math.max(0, Math.floor(c.width * rx0));
            const y0 = Math.max(0, Math.floor(c.height * ry0));
            const x1 = Math.min(c.width, Math.ceil(c.width * rx1));
            const y1 = Math.min(c.height, Math.ceil(c.height * ry1));
            const d = c.getContext('2d').getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
            let count = 0, dark = 0, minX = 1e9, maxX = -1;
            const w = Math.max(1, x1 - x0);
            for (let i = 0; i < d.length; i += 4) {
                const lum = Math.max(d[i], d[i + 1], d[i + 2]);
                const px = (i / 4) % w + x0;
                if (lum >= lumMin && d[i + 3] > 200) {
                    count++;
                    if (px < minX) minX = px;
                    if (px > maxX) maxX = px;
                } else if (lum > 12) dark++;
            }
            return { w: c.width, h: c.height, count, dark, minX: maxX >= 0 ? minX : -1, maxX };
        }""",
        [selector, rx0, ry0, rx1, ry1, lum_min],
    )


def main():
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="mw_e2e3_") as tmp:
        proj = Path(tmp) / "projects"
        shutil.copytree(ROOT / "projects", proj)
        cmd = [str(SERVER_EXE), "--port", str(port), "--frontend", str(ROOT / "frontend"), "--projects", str(proj)]
        proc = subprocess.Popen(cmd, cwd=ROOT, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        try:
            for _ in range(80):
                try:
                    with urlopen(f"{base}/api/health", timeout=1) as r:
                        if json.load(r).get("ok"):
                            break
                except OSError:
                    time.sleep(0.15)
            else:
                raise RuntimeError("Server failed to start")

            bad_http = []
            page_errors = []
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="msedge", headless=True)
                ctx = browser.new_context(viewport={"width": 1440, "height": 900})
                page = ctx.new_page()
                page.on("response", lambda r: bad_http.append((r.status, r.url)) if r.status >= 400 and "/favicon" not in r.url else None)
                page.on("pageerror", lambda e: page_errors.append(str(e)))

                # --- Project 1: 朝夜之馆 ---
                r1 = api_post(base, "/api/rgpj/open", {"path": RGPJ_1, "episode": "001夜之第一期"})
                assert r1.get("ok"), f"Failed open P1: {r1}"
                page.goto(base, wait_until="networkidle")
                page.wait_for_function("() => window.MW && MW.S.ready && MW.S.tl && MW.S.tl.segments.length > 10", timeout=20000)

                # Confirm no relink modal
                relink_visible = page.locator("#mwRelink").count() > 0 and page.locator("#mwRelink").is_visible()
                assert not relink_visible, "Unexpected missing asset modal on 朝夜之馆"

                # 1. Preview resolution default (960x540) + toggle full (1920x1080) + toggle back
                dims_prev = page.evaluate("() => ({ q: MW.S.view.quality, w: document.getElementById('stageCanvas').width, h: document.getElementById('stageCanvas').height })")
                assert dims_prev == {"q": "preview", "w": 960, "h": 540}, f"Expected preview 960x540, got {dims_prev}"

                # qualitySeg lives in the transport bar, which is only visible in Pro/AVG modes
                page.evaluate("() => MW.setMode('pro')")
                page.wait_for_timeout(200)
                page.click('#qualitySeg button[data-q="full"]')
                page.wait_for_timeout(150)
                dims_full = page.evaluate("() => ({ q: MW.S.view.quality, w: document.getElementById('stageCanvas').width, h: document.getElementById('stageCanvas').height })")
                assert dims_full == {"q": "full", "w": 1920, "h": 1080}, f"Expected full 1920x1080, got {dims_full}"

                page.click('#qualitySeg button[data-q="preview"]')
                page.wait_for_timeout(150)
                dims_back = page.evaluate("() => ({ q: MW.S.view.quality, w: document.getElementById('stageCanvas').width, h: document.getElementById('stageCanvas').height })")
                assert dims_back == {"q": "preview", "w": 960, "h": 540}, f"Expected back to 960x540, got {dims_back}"

                # 2. Echo Normal mode: inspector underlined sub-groups + collapsible + script preview
                page.evaluate("() => MW.setMode('normal')")
                page.wait_for_timeout(200)
                page.locator('#echoNormal [data-open="media-Bubble"]').click()
                page.wait_for_timeout(150)
                # Click '气泡' card or '主界面'
                cards = page.locator('#echoNormal .en-card')
                assert cards.count() >= 1, "No Bubble cards in Echo Normal mode"
                cards.first.click()
                page.wait_for_timeout(150)
                group_info = page.evaluate("""() => [...document.querySelectorAll('#echoNormal .en-group-head')].map(el => ({
                    title: el.textContent.trim(),
                    bbw: parseFloat(getComputedStyle(el).borderBottomWidth),
                    bbc: getComputedStyle(el).borderBottomColor,
                    folded: el.parentElement.classList.contains('folded')
                }))""")
                titles = [g["title"] for g in group_info]
                assert "气泡" in titles and "主文本" in titles and "头文本" in titles, f"Expected [气泡, 主文本, 头文本], got {titles}"
                assert all(g["bbw"] >= 1.0 for g in group_info), f"Expected underline border-bottom on all group heads: {group_info}"
                # Check skin underline on studio too
                page.evaluate("() => window.MWSkin && MWSkin.set('studio', 'light')")
                page.wait_for_timeout(100)
                studio_bbw = page.evaluate("""() => [...document.querySelectorAll('#echoNormal .en-group-head')].map(el => parseFloat(getComputedStyle(el).borderBottomWidth))""")
                assert all(w >= 1.0 for w in studio_bbw), f"Studio group head underline missing: {studio_bbw}"
                page.evaluate("() => window.MWSkin && MWSkin.set('echo', 'light')")
                page.wait_for_timeout(100)
                # Collapse test
                page.click('#echoNormal [data-gfold="主文本"]')
                page.wait_for_timeout(100)
                folded_state = page.evaluate("() => document.querySelector('#echoNormal [data-gfold=\"主文本\"]').parentElement.classList.contains('folded')")
                assert folded_state is True, "Group fold click did not collapse [主文本]"
                page.click('#echoNormal [data-gfold="主文本"]')

                # 2b. Echo Normal media preview: natural-size × scale (parity with Echo), transparent bg, export menu, native context menu
                page.locator('#echoNormal [data-open="media-Animation"]').click()
                page.wait_for_timeout(200)
                page.evaluate("() => { const S = MWEcho.state; S.sel = S.media.find(m => m.name === '东海_2_尴尬'); MWEcho.reload(); }")
                page.wait_for_function("() => { const i = document.querySelector('#enCanvas .cv-obj img'); return i && i.complete && i.naturalWidth >= 4000; }", timeout=15000)
                page.wait_for_timeout(250)
                pv = page.evaluate("""() => {
                    const img = document.querySelector('#enCanvas .cv-obj img');
                    const r = img.getBoundingClientRect();
                    const g = getComputedStyle(document.querySelector('#enCanvas .cv-grid'));
                    const dot = document.querySelector('#enCanvas .ipw-dot[data-ipw="g0"][data-p="p2"]');
                    return { nw: img.naturalWidth, nwH: img.naturalHeight, offsetH: img.offsetHeight, heightAttr: img.hasAttribute('height'),
                        w: r.width, h: r.height, grid: g.backgroundImage, dotLeft: dot ? parseFloat(dot.style.left) : -1 };
                }""")
                assert pv["nw"] == 4000 and pv["nwH"] == 6000 and pv["offsetH"] == 6000 and not pv["heightAttr"], f"Animation preview img should keep natural size: {pv}"
                assert pv["h"] > 100, f"Animation preview scale mismatch (expected Echo natural×scale): {pv}"
                assert "canvas.png" in pv["grid"], f"Preview canvas not using Echo canvas.png: {pv['grid']}"
                assert abs(pv["dotLeft"] - 1541) < 2, f"IPW green handle should use natural×scale (341+4000*0.3=1541): {pv}"
                page.locator('#echoNormal [data-open="media-Background"]').click()
                page.wait_for_timeout(200)
                page.evaluate("() => { const S = MWEcho.state; S.sel = S.media.find(m => m.name === '透明背景'); MWEcho.reload(); }")
                page.wait_for_timeout(250)
                assert page.locator('#enCanvas .cv-demo-bgempty').count() == 1, "Background(filepath=empty) preview should be transparent stage"
                page.locator('#echoNormal [data-act="exportScripts"]').click()
                page.wait_for_timeout(200)
                xm = page.evaluate("() => ({ n: document.querySelectorAll('.en-xmenu [data-efmt]').length, on: document.querySelectorAll('.en-xmenu .en-xitem.on').length, go: document.querySelector('.en-xmenu [data-ego]')?.textContent })")
                assert xm["n"] == 4 and xm["on"] == 3 and "(3)" in (xm["go"] or ""), f"Export menu unexpected: {xm}"
                page.keyboard.press("Escape")
                page.wait_for_timeout(100)
                assert page.locator('.en-xmenu').count() == 0, "Export menu did not close on Escape"
                page.locator('#cvViewport').click(button="right", position={"x": 120, "y": 100})
                page.wait_for_timeout(150)
                ctx_items = page.evaluate("() => [...document.querySelectorAll('#ctxRoot .ctx-menu .ctx-item')].map(b => b.textContent.trim())")
                assert any("保存工程" in x for x in ctx_items), f"Native context menu missing on canvas: {ctx_items}"
                assert not any(x in " ".join(ctx_items) for x in ("重新加载", "检查", "另存为", "Back", "Reload")), f"Browser menu leaked: {ctx_items}"
                page.keyboard.press("Escape")
                page.wait_for_timeout(100)

                # 3. Pro Mode: seek to line 354 and inspect rendered canvas pixels (banner + dialog text + speaker name!)
                page.evaluate("() => { MW.setMode('pro'); MW.selectLine(354, { seek: true }); MW.Stage.draw(MW.S.time); }")
                page.wait_for_timeout(600)
                page.evaluate("() => MW.Stage.draw(MW.S.time)")
                # Banner area: top 0.5%..5.5%, center x 0.35..0.65 (no overflow past 0.72!)
                banner_center = count_bright_pixels(page, "#stageCanvas", 0.35, 0.005, 0.65, 0.055, lum_min=175)
                banner_right_leak = count_bright_pixels(page, "#stageCanvas", 0.73, 0.008, 0.80, 0.052, lum_min=195)
                # Speaker name '冬海' on nameplate (~x 0.44..0.58, y 0.74..0.81) and dialogue body (~x 0.16..0.75, y 0.82..0.95)
                pro_header = count_bright_pixels(page, "#stageCanvas", 0.44, 0.74, 0.58, 0.81, lum_min=190)
                pro_body = count_bright_pixels(page, "#stageCanvas", 0.16, 0.82, 0.75, 0.95, lum_min=190)
                assert banner_center["count"] > 40, f"Banner text missing in Pro mode: {banner_center}"
                assert pro_header["count"] > 30, f"Speaker name '冬海' missing/occluded in Pro mode: {pro_header}"
                assert pro_body["count"] > 80, f"Dialogue body text missing/occluded in Pro mode: {pro_body}"

                # 4. AVG Mode: check #avgMirror pixels, zero idle spin, card & pure-text right-click frame preview!
                page.evaluate("() => { MW.setMode('avg'); MW.selectLine(354, { seek: true }); }")
                page.wait_for_timeout(450)
                avg_header = count_bright_pixels(page, "#avgMirror", 0.44, 0.74, 0.58, 0.81, lum_min=190)
                avg_body = count_bright_pixels(page, "#avgMirror", 0.16, 0.82, 0.75, 0.95, lum_min=190)
                avg_banner = count_bright_pixels(page, "#avgMirror", 0.35, 0.005, 0.65, 0.055, lum_min=175)
                assert avg_banner["count"] > 40, f"Banner text missing in AVG mirror: {avg_banner}"
                assert avg_header["count"] > 30, f"Speaker name missing/occluded in AVG mirror: {avg_header}"
                assert avg_body["count"] > 80, f"Dialogue body text missing/occluded in AVG mirror: {avg_body}"

                # Check idle mirror paint count = 0 when paused
                idle_draws = page.evaluate("""() => new Promise(res => {
                    const c = document.getElementById('avgMirror');
                    const g = c.getContext('2d');
                    const orig = g.drawImage.bind(g);
                    let n = 0;
                    g.drawImage = function() { n++; return orig.apply(this, arguments); };
                    setTimeout(() => { g.drawImage = orig; res(n); }, 450);
                })""")
                assert idle_draws == 0, f"AVG mirror still polling in idle: {idle_draws} drawImage calls in 450ms"

                # AVG card right-click frame preview
                card_354 = page.locator('#avgBlocks [data-blk="blk-354"]')
                card_354.scroll_into_view_if_needed()
                card_354.click(button="right")
                page.wait_for_timeout(120)
                prev_btn = page.locator(".avg-menu button", has_text="预览第 354 行画面")
                assert prev_btn.count() == 1, "AVG card context menu missing line preview button"
                prev_btn.click()
                page.wait_for_timeout(350)
                assert page.locator("#rglLinePreview").is_visible(), "#rglLinePreview not visible after AVG card preview click"
                lp_stats = count_bright_pixels(page, "#rglLinePreview canvas.lp-canvas", 0.16, 0.82, 0.75, 0.95, lum_min=130)
                assert lp_stats["count"] > 10, f"AVG preview popup dialog text missing: {lp_stats}"
                page.keyboard.press("Escape")

                # AVG pure-text right-click frame preview
                page.locator('#avgBlocks [data-view="text"]').click()
                page.wait_for_timeout(150)
                row_354 = page.locator('#avgBlocks .avg-blk-text[data-blk="blk-354"]')
                row_354.scroll_into_view_if_needed()
                row_354.click(button="right")
                page.wait_for_timeout(120)
                page.locator(".avg-menu button", has_text="预览").click()
                page.wait_for_timeout(350)
                assert page.locator("#rglLinePreview").is_visible(), "#rglLinePreview not visible from AVG text view"
                page.keyboard.press("Escape")

                # Broken images check across P1
                broken1 = page.evaluate("""() => [...document.querySelectorAll('img')].filter(i => i.getAttribute('src') && i.complete && i.naturalWidth === 0).map(i => i.src)""")
                assert not broken1, f"P1 broken imgs: {broken1}"

                # --- Project 2: 无限开拓地带 ---
                r2 = api_post(base, "/api/rgpj/open", {"path": RGPJ_2, "episode": "第三集"})
                assert r2.get("ok"), f"Failed open P2: {r2}"
                page.reload(wait_until="networkidle")
                page.wait_for_function("() => window.MW && MW.S.ready && MW.S.tl && MW.S.tl.segments.length > 10", timeout=20000)
                p2_line = page.evaluate("() => { const s = MW.S.tl.segments.find(s => s.frames > 0 && (s.kind === 'dialog' || s.kind === 'dialogue')); return s ? s.line : 1; }")
                page.evaluate("(n) => { MW.setMode('pro'); MW.selectLine(n, { seek: true }); }", p2_line)
                page.wait_for_timeout(500)
                p2_stage = count_bright_pixels(page, "#stageCanvas", 0.05, 0.05, 0.95, 0.95, lum_min=30)
                assert p2_stage["count"] + p2_stage["dark"] > 5000, f"P2 stage unexpectedly empty: {p2_stage}"
                broken2 = page.evaluate("""() => [...document.querySelectorAll('img')].filter(i => i.getAttribute('src') && i.complete && i.naturalWidth === 0).map(i => i.src)""")
                assert not broken2, f"P2 broken imgs: {broken2}"

                # --- Project 3: 千亿小剧场 ---
                r3 = api_post(base, "/api/rgpj/open", {"path": RGPJ_3, "episode": "俊达萌单独"})
                assert r3.get("ok"), f"Failed open P3: {r3}"
                page.reload(wait_until="networkidle")
                page.wait_for_function("() => window.MW && MW.S.ready && MW.S.tl && MW.S.tl.segments.length > 5", timeout=20000)
                p3_line = page.evaluate("() => { const s = MW.S.tl.segments.find(s => s.frames > 0 && (s.kind === 'dialog' || s.kind === 'dialogue')); return s ? s.line : 1; }")
                page.evaluate("(n) => { MW.setMode('pro'); MW.selectLine(n, { seek: true }); }", p3_line)
                page.wait_for_timeout(500)
                p3_stage = count_bright_pixels(page, "#stageCanvas", 0.05, 0.05, 0.95, 0.95, lum_min=30)
                assert p3_stage["count"] + p3_stage["dark"] > 5000, f"P3 stage unexpectedly empty: {p3_stage}"
                broken3 = page.evaluate("""() => [...document.querySelectorAll('img')].filter(i => i.getAttribute('src') && i.complete && i.naturalWidth === 0).map(i => i.src)""")
                assert not broken3, f"P3 broken imgs: {broken3}"

                browser.close()

            assert not bad_http, f"Unexpected HTTP errors: {bad_http}"
            assert not page_errors, f"Page console errors: {page_errors}"

            print(json.dumps({
                "ok": True,
                "p1_preview_dims": dims_prev,
                "p1_full_dims": dims_full,
                "p1_back_dims": dims_back,
                "p1_echo_groups": group_info,
                "p1_banner_center": banner_center,
                "p1_banner_right_leak": banner_right_leak,
                "p1_pro_header": pro_header,
                "p1_pro_body": pro_body,
                "p1_avg_banner": avg_banner,
                "p1_avg_header": avg_header,
                "p1_avg_body": avg_body,
                "p1_avg_idle_draws": idle_draws,
                "p1_lp_stats": lp_stats,
                "p2_stage": p2_stage,
                "p3_stage": p3_stage,
            }, ensure_ascii=False, indent=2))
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()


if __name__ == "__main__":
    main()
