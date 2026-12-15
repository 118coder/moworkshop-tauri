#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · UI 视觉与样式批量导出预览工具（重构辅助）

一次命令生成全部皮肤 / 明暗 / 关键模式的真实截图、计算样式 JSON（含回声 7 色校对、
检查器方框与 RGL 行号槽对齐测量），以及可直接在浏览器打开的 HTML 图册对照页（index.html）。

用法：
  python tools/ui_preview.py --base http://127.0.0.1:8799
  python tools/ui_preview.py --base http://127.0.0.1:8799 --skins echo,studio --themes light,dark --scale 1600x900
  python tools/ui_preview.py --base http://127.0.0.1:8799 --only normal-char,normal-script,gallery --out shots/ui-preview
"""
import argparse
import html
import json
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
LIVE = os.path.join(HERE, "ui_skin", "ui_live.mjs")
sys.path.insert(0, os.path.join(HERE, "ui_skin"))
try:
    from skin_registry import load_skins as _load_skins
except ImportError:
    _load_skins = None


def discovered_skins():
    if _load_skins:
        try:
            skins, _ = _load_skins()
            if skins:
                return [s["id"] for s in skins]
        except Exception:
            pass
    return ["echo", "studio"]

VIEWS = [
    ("normal-char", "?shot=normal&char=%E7%AC%A6%E8%AF%86&freeze=1", "普通 · 角色/检查器方框"),
    ("normal-script", "?shot=normal&tab=script&line=120&freeze=1", "普通 · 剧本与行号槽"),
    ("normal-audio", "?shot=normal&media=Audio&freeze=1", "普通 · 媒体音频列表"),
    ("pro-script", "?shot=pro&mode=pro&dock=script&freeze=1", "专业 · 剧本与全轨道"),
    ("avg-debug", "?shot=avg&mode=avg&avgview=debug&freeze=1", "AVG · 调试双预览"),
    ("stage", "?mode=stage&freeze=1", "演出台 · 三栏舞台"),
    ("settings", "?shot=settings&freeze=1", "弹窗 · 通用设置"),
    ("gallery", "?gallery=1&freeze=1", "活样式指南 · 控件与色板"),
]

PROBE_JS = r"""
(() => {
  const rs = getComputedStyle(document.documentElement);
  const pick = (el, prop) => el ? getComputedStyle(el)[prop] : null;
  const spec = document.getElementById('gEchoSpecHost');
  const g = (spec && spec.querySelector('.rgl-gutter')) || document.getElementById('rglGutter');
  const h = (spec && spec.querySelector('.rgl-highlight')) || document.getElementById('rglHighlight');
  const ln1 = g ? g.querySelector('.ln[data-line="1"]') : null;
  const visible = g && g.getClientRects().length > 0;
  const rglTopDiff = (visible && ln1 && h)
    ? Number(((h.getBoundingClientRect().top + parseFloat(getComputedStyle(h).paddingTop) - h.scrollTop) - ln1.getBoundingClientRect().top).toFixed(2))
    : null;
  const en = (spec && spec.querySelector('#echoNormal')) || document.getElementById('echoNormal');
  const valEl = (en || document).querySelector('.en-row .val:not(.plain)');
  const toolsEl = (en || document).querySelector('.en-left-tools');
  const secEl = (en || document).querySelector('.en-sec-head');
  const railEl = (spec && spec.querySelector('.echo-rail')) || document.querySelector('.echo-rail');
  const leftEl = (en || document).querySelector('.en-left');
  return {
    title: document.title,
    skin: document.documentElement.dataset.skin || '',
    theme: document.documentElement.dataset.theme || '',
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth,
    rglTopDiffPx: rglTopDiff,
    inspectorBoxBorder: pick(valEl, 'border'),
    inspectorBoxBg: pick(valEl, 'backgroundColor'),
    echoPalette: {
      railBg: pick(railEl, 'backgroundColor'),
      toolsBg: pick(toolsEl, 'backgroundColor'),
      secBg: pick(secEl, 'backgroundColor'),
      secFg: pick(secEl, 'color'),
      listBg: pick(leftEl, 'backgroundColor'),
      listFg: en ? getComputedStyle(en).color : null,
      accentToken: rs.getPropertyValue('--accent').trim(),
      warnToken: rs.getPropertyValue('--warn').trim(),
    },
  };
})()
"""


def run_shot(base, view_id, query, skin, theme, w, h, out_png, probe_file):
    cmd = [
        "node", LIVE,
        "--base", base,
        "--url", query,
        "--skin", skin,
        "--theme", theme,
        "--width", str(w),
        "--height", str(h),
        "--wait", "600",
        "--probe-file", probe_file,
        "--out", out_png,
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
    out = r.stdout + r.stderr
    probe = None
    for line in out.splitlines():
        if line.startswith("probe = "):
            try:
                probe = json.loads(line[len("probe = "):])
            except ValueError:
                pass
    return r.returncode == 0 and os.path.isfile(out_png), probe, out[-240:]


def build_html(records, meta):
    cards = []
    for rec in records:
        p = rec.get("probe") or {}
        pal = p.get("echoPalette") or {}
        badges = []
        if p.get("overflowX"):
            badges.append(f'<span class="bad">横向溢出 {p.get("scrollWidth")}>{p.get("innerWidth")}</span>')
        else:
            badges.append('<span class="ok">无横向溢出</span>')
        if p.get("rglTopDiffPx") is not None:
            ok_diff = abs(p["rglTopDiffPx"]) <= 0.5
            badges.append(f'<span class="{"ok" if ok_diff else "bad"}">行号顶差 {p["rglTopDiffPx"]}px</span>')
        if p.get("inspectorBoxBorder"):
            badges.append(f'<span class="ok">方框 {html.escape(p["inspectorBoxBorder"])}</span>')
        swatches = "".join(
            f'<i title="{html.escape(k)}: {html.escape(str(v))}" style="background:{html.escape(str(v))}"></i>'
            for k, v in pal.items() if v and ("#" in str(v) or "rgb" in str(v))
        )
        cards.append(f"""
        <article class="card" data-skin="{html.escape(rec['skin'])}" data-theme="{html.escape(rec['theme'])}">
          <header>
            <b>{html.escape(rec['skin'])} · {html.escape(rec['theme'])} · {html.escape(rec['label'])}</b>
            <div class="badges">{''.join(badges)}</div>
          </header>
          <a href="{html.escape(rec['file'])}" target="_blank" rel="noopener">
            <img loading="lazy" src="{html.escape(rec['file'])}" alt="{html.escape(rec['label'])}">
          </a>
          <footer>
            <div class="swatches">{swatches}</div>
            <a class="dl" href="{html.escape(rec['file'])}" download>下载 PNG</a>
          </footer>
        </article>""")

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>摸工坊 · UI 视觉与样式预览图册</title>
<style>
  body {{ margin:0; font:13px/1.5 "Microsoft YaHei UI",sans-serif; background:#f0f0f0; color:#555555; }}
  .bar {{ position:sticky; top:0; z-index:10; display:flex; flex-wrap:wrap; align-items:center; gap:12px; padding:12px 20px; background:#555555; color:#fff; }}
  .bar h1 {{ margin:0; font-size:16px; }}
  .bar button {{ border:1px solid rgba(255,255,255,.3); background:transparent; color:#fff; padding:5px 10px; border-radius:4px; cursor:pointer; }}
  .bar button.active {{ background:#158cba; border-color:#158cba; }}
  .bar a.json {{ margin-left:auto; color:#fff; background:#ff851b; padding:5px 12px; border-radius:4px; text-decoration:none; font-weight:600; }}
  main {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(460px,1fr)); gap:16px; padding:18px 20px 36px; }}
  .card {{ background:#fff; border:1px solid #ced4da; border-radius:6px; overflow:hidden; display:flex; flex-direction:column; }}
  .card header, .card footer {{ display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 12px; border-bottom:1px solid #eee; flex-wrap:wrap; }}
  .card footer {{ border-top:1px solid #eee; border-bottom:0; }}
  .card img {{ display:block; width:100%; height:auto; background:#1e1f22; }}
  .badges {{ display:flex; gap:6px; flex-wrap:wrap; }}
  .ok {{ background:#e6f6ec; color:#1d7021; padding:2px 7px; border-radius:99px; font-size:11px; font-family:Consolas,monospace; }}
  .bad {{ background:#fdeaea; color:#c02828; padding:2px 7px; border-radius:99px; font-size:11px; font-family:Consolas,monospace; }}
  .swatches {{ display:flex; gap:4px; align-items:center; }}
  .swatches i {{ width:16px; height:16px; border-radius:3px; border:1px solid rgba(0,0,0,.18); display:inline-block; }}
  .dl {{ color:#158cba; text-decoration:none; font-weight:600; }}
</style>
</head>
<body>
  <div class="bar">
    <h1>摸工坊 · UI 视觉与样式预览图册</h1>
    <span>{html.escape(meta['scale'])} · 生成于 {html.escape(meta['generatedAt'])}</span>
    <button class="active" data-flt="all">全部 ({len(records)})</button>
    {''.join(f'<button data-flt="{html.escape(s)}">{html.escape(s)}</button>' for s in meta.get('skins', []))}
    <button data-flt="light">light</button>
    <button data-flt="dark">dark</button>
    <a class="json" href="styles.json" download>下载样式 JSON</a>
  </div>
  <main>{''.join(cards)}</main>
  <script>
    document.querySelectorAll('[data-flt]').forEach(b => b.onclick = () => {{
      document.querySelectorAll('[data-flt]').forEach(x => x.classList.toggle('active', x === b));
      const f = b.dataset.flt;
      document.querySelectorAll('.card').forEach(c => {{
        const show = f === 'all' || c.dataset.skin === f || c.dataset.theme === f;
        c.style.display = show ? '' : 'none';
      }});
    }});
  </script>
</body>
</html>"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8799")
    ap.add_argument("--skins", default=",".join(discovered_skins()))
    ap.add_argument("--themes", default="light,dark")
    ap.add_argument("--only", default="")
    ap.add_argument("--scale", default="1600x900")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(HERE), "shots", "ui-preview"))
    args = ap.parse_args()

    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)
    w, h = [int(x) for x in args.scale.lower().split("x")]
    skins = [s.strip() for s in args.skins.split(",") if s.strip()]
    themes = [t.strip() for t in args.themes.split(",") if t.strip()]
    wanted = {k.strip() for k in args.only.split(",") if k.strip()}
    views = [v for v in VIEWS if not wanted or v[0] in wanted]

    records = []
    with tempfile.TemporaryDirectory(prefix="mw_preview_") as tmp:
        probe_path = os.path.join(tmp, "probe.js")
        with open(probe_path, "w", encoding="utf-8") as f:
            f.write(PROBE_JS)
        for skin in skins:
            for theme in themes:
                for vid, query, label in views:
                    fname = f"{skin}-{theme}-{vid}.png"
                    png = os.path.join(out_dir, fname)
                    ok, probe, tail = run_shot(args.base, vid, query, skin, theme, w, h, png, probe_path)
                    print(f"[{'OK' if ok else 'FAIL'}] {fname}  align={probe.get('rglTopDiffPx') if probe else '-'}")
                    if ok:
                        records.append({"skin": skin, "theme": theme, "view": vid, "label": label, "file": fname, "probe": probe})
                    else:
                        print("  detail:", tail)

    meta = {"generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"), "scale": args.scale, "base": args.base, "skins": skins}
    with open(os.path.join(out_dir, "styles.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "records": records}, f, ensure_ascii=False, indent=2)
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(build_html(records, meta))
    print(f"\n预览图册已生成：{os.path.join(out_dir, 'index.html')}（共 {len(records)} 张）")


if __name__ == "__main__":
    main()
