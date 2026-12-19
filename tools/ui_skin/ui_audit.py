#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 界面运行时审计

用无头 Edge 打开页面（带 ?audit=1），把 js/ui-audit.js 的检查结果取回来汇总：
文字对比度不够 / 字号小于 11px / 文字被裁切 / 整页横向溢出。

依赖：本机 Microsoft Edge。先启动本地服务，再跑：
  python tools/ui_audit.py --base http://127.0.0.1:8787                       # 默认亮色，三模式 + 设置弹窗
  python tools/ui_audit.py --base http://127.0.0.1:8787 --theme dark
  python tools/ui_audit.py --base http://127.0.0.1:8787 --skin lucian --theme dark
  python tools/ui_audit.py --base http://127.0.0.1:8787 --probe "document.querySelector('#tlScroll').scrollTop" --only pro

退出码：0 = 没有低于 4.5 的正文对比度、没有 <11px 字号；1 = 有问题或页面打不开。
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import shutil
from urllib.parse import quote

EDGE_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]

# (名字, 查询串)——与 tools/ui_snapshot.py 的 SHOTS 表对应，覆盖三种模式和全部弹窗
PAGES = [
    ("normal", "?shot=normal&media=Background"),
    ("normal-pos", "?shot=normal&media=Pos"),
    ("normal-anim", "?shot=normal&media=Animation&sel=%E5%8F%B2%E8%80%90%E5%B0%94_%E5%BC%80%E5%BF%83"),
    ("normal-audio", "?shot=normal&media=Audio"),
    ("echo", "?shot=normal&tab=script&line=120"),
    ("pro", "?shot=pro&mode=pro"),
    ("pro-script", "?mode=pro&shot=pro&dock=script"),
    ("pro-focus", "?mode=pro&shot=pro&focus=1"),
    ("avg", "?shot=avg&mode=avg"),
    ("avg-debug", "?shot=avg&mode=avg&avgview=debug"),
    ("export", "?shot=export"),
    ("import", "?shot=import"),
    ("settings", "?shot=settings"),
    ("settings-ai", "?shot=ai-settings"),
    ("ai", "?shot=ai"),
    ("mcp", "?shot=mcp"),
    ("problems", "?shot=problems"),
    ("rgpj", "?shot=rgpj"),
    ("project", "?shot=project"),
]


def find_edge():
    for p in EDGE_CANDIDATES:
        if os.path.isfile(p):
            return p
    raise SystemExit("找不到 Microsoft Edge")


def audit(edge, base, query, skin, theme, probe, scale, profile_root):
    extra = ["audit=1"]
    if skin:
        extra.append("skin=" + quote(skin))
    if theme:
        extra.append("theme=" + quote(theme))
    if probe:
        extra.append("probe=" + quote(probe))
    url = "{}/{}{}{}".format(base, query, "&" if "?" in query else "?", "&".join(extra))
    # 无头浏览器的用户数据目录放在项目盘（不占 C 盘），用完即删
    tmp = tempfile.mkdtemp(prefix="audit-", dir=profile_root)
    try:
        cmd = [edge, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
               "--window-size=" + scale, "--user-data-dir=" + tmp, "--virtual-time-budget=9000", "--dump-dom", url]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
        m = re.search(r'<pre id="auditOut"[^>]*>(.*?)</pre>', r.stdout, re.S)
        if not m:
            return None, "没取到审计结果（页面可能没打开，或脚本没跑完）"
        import html
        return json.loads(html.unescape(m.group(1))), None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def audit_live(base, query, skin, theme, probe, scale):
    """真实窗口引擎：用 ui_live.mjs（调试协议驱动 Edge）按 --scale 的真实尺寸打开页面再取审计结果。
    无头的「导出 DOM」模式窗口固定只有 754×487 左右、--window-size 不生效，量到的是窄窗口下的布局；
    要量用户实际看到的 1600×900 就用这个（需要 Node 22 以上）。"""
    extra = ["audit=1"]
    if skin:
        extra.append("skin=" + quote(skin))
    if theme:
        extra.append("theme=" + quote(theme))
    if probe:
        extra.append("probe=" + quote(probe))
    q = query.lstrip("?") + "&" + "&".join(extra)
    live = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui_live.mjs")
    cmd = ["node", live, "--base", base, "--url", q, "--audit", "--width", scale.split("x")[0], "--height", scale.split("x")[1]]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
    except FileNotFoundError:
        return None, "找不到 node：--live 需要 Node 22 以上"
    m = re.search(r"^AUDIT_JSON=(.*)$", r.stdout, re.M)
    if not m or m.group(1).strip() in ("", "{}"):
        return None, "没取到审计结果（页面可能没打开，或脚本没跑完）"
    return json.loads(m.group(1)), None


def main():
    # Windows 控制台默认 GBK，页面文字里有 emoji 时会打印失败：打不出的字符用 ? 代替
    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8787")
    ap.add_argument("--skin", default="")
    ap.add_argument("--theme", default="", help="light / dark")
    ap.add_argument("--only", default="", help="只查指定页面，逗号分隔，名字见 PAGES 表")
    ap.add_argument("--probe", default="", help="调试：在页面里求值的 JS 表达式")
    ap.add_argument("--scale", default="1600x900")
    ap.add_argument("--live", action="store_true",
                    help="用真实窗口引擎（ui_live.mjs，需要 Node 22 以上）：按 --scale 的真实尺寸打开页面再量。"
                         "默认的「导出 DOM」模式窗口只有 754×487 左右，量的是窄窗口下的布局")
    ap.add_argument("--full", action="store_true", help="打印全部条目（默认每类只打印前 12 条）")
    ap.add_argument("--json", default="", help="把全部页面的完整结果另存为 UTF-8 JSON 文件")
    ap.add_argument("--profile-root", default=os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), ".ui-audit-tmp"),
                    help="无头浏览器临时用户数据目录的存放位置（默认在项目盘下，用完自动删除）")
    args = ap.parse_args()
    edge = None if args.live else find_edge()
    if not args.live:
        os.makedirs(args.profile_root, exist_ok=True)
    wanted = [s.strip() for s in args.only.split(",") if s.strip()]
    pages = [p for p in PAGES if not wanted or p[0] in wanted]
    bad = 0
    dump = {}
    for name, query in pages:
        if args.live:
            res, err = audit_live(args.base, query, args.skin, args.theme, args.probe, args.scale)
        else:
            res, err = audit(edge, args.base, query, args.skin, args.theme, args.probe, args.scale, args.profile_root)
        print("=" * 70)
        if err:
            print("[%s] %s" % (name, err))
            bad += 1
            continue
        dump[name] = res
        st = res.get("stats", {})
        print("[%s] 皮肤 %s · 明暗 %s · 查了 %s 处文字 · 最低对比度 %s" % (name, st.get("skin"), st.get("theme"), st.get("textsChecked"), st.get("minContrast")))
        if res.get("probe") is not None:
            print("  probe = %s" % res["probe"])
        for key, title in (("lowContrast", "对比度不够"), ("smallText", "字号小于 11px"), ("clipped", "文字被裁切")):
            items = res.get(key, [])
            if not items:
                continue
            print("  ▲ %s：%d 条" % (title, len(items)))
            for it in (items if args.full else items[:12]):
                if key == "lowContrast":
                    print("     %.2f (需 %.1f)  %s  「%s」 %s" % (it["ratio"], it["need"], it["path"], it["text"], it["font"]))
                elif key == "smallText":
                    print("     %s  %s  「%s」" % (it["font"], it["path"], it["text"]))
                else:
                    print("     内容 %spx / 容器 %spx  %s  「%s」" % (it["scroll"], it["client"], it["path"], it["text"]))
        if res.get("overflowX"):
            print("  ▲ 整页出现横向滚动")
        hard = len(res.get("lowContrast", [])) + len(res.get("smallText", []))
        print("  → %s" % ("需要处理" if hard else "对比度和字号都达标"))
        bad += 1 if hard else 0
    print("=" * 70)
    print("审计结束：%d/%d 个页面需要处理" % (bad, len(pages)))
    if args.json:
        import json
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(dump, f, ensure_ascii=False, indent=1)
        print("完整结果已存：%s" % os.path.abspath(args.json))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
