#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 无头自检工具

用途：不开窗口、不盯屏幕，跑完前端 17 项自检并返回退出码，适合改完 UI 立刻回归。

用法：
  python tools/ui_test.py
  python tools/ui_test.py --base http://127.0.0.1:8799 --json
  python tools/ui_test.py --selftest-param "?selftest=1&line=120"

退出码：0 全过；1 有失败；2 环境/加载错误。
"""
import argparse
import os
import re
import subprocess
import sys

EDGE_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def find_edge():
    for p in EDGE_CANDIDATES:
        if os.path.isfile(p):
            return p
    raise SystemExit("找不到 Microsoft Edge。")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8799")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument("--selftest-param", default="?selftest=1")
    ap.add_argument("--timeout", type=int, default=120)
    args = ap.parse_args()

    edge = find_edge()
    profile = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".ui-test-profile"))
    cmd = [
        edge, "--headless=new", "--disable-gpu",
        "--no-first-run", "--no-default-browser-check",
        f"--user-data-dir={profile}",
        "--virtual-time-budget=12000",
        "--dump-dom",
        f"{args.base}/{args.selftest_param}",
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=args.timeout, encoding="utf-8", errors="ignore")
    dom = r.stdout or ""
    m = re.search(r"<title>([^<]*)</title>", dom)
    title = m.group(1) if m else "(没有拿到标题)"
    mm = re.search(r'id="selftest"[^>]*>(.*?)</div>', dom, re.S)
    body = mm.group(1) if mm else ""
    lines = [ln.strip() for ln in body.splitlines() if ln.strip()]
    passed = [ln for ln in lines if ln.startswith("PASS")]
    failed = [ln for ln in lines if ln.startswith("FAIL")]

    if args.json:
        import json
        print(json.dumps({
            "title": title, "passed": len(passed), "failed": len(failed),
            "total": len(passed) + len(failed), "failures": failed,
        }, ensure_ascii=False, indent=2))
    else:
        print(f"标题：{title}")
        for ln in lines:
            print("  " + ln)
        print(f"\n结果：{len(passed)} 通过 / {len(failed)} 失败")

    if not lines:
        return 2
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
