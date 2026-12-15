#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""结构化差分：比较 Echo oracle 与摸工坊 oracle 的指定字段。

用法：python tools/parity/parity_diff.py echo.json ours.json --focus statements --report report.json
"""
import argparse
import json
import math
from pathlib import Path


def diff(a, b, path="$", tol=1e-6, limit=50):
    out = []
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            if len(out) >= limit:
                break
            if k not in a:
                out.append({"path": f"{path}.{k}", "kind": "missing_in_echo", "ours": b[k]})
            elif k not in b:
                out.append({"path": f"{path}.{k}", "kind": "missing_in_ours", "echo": a[k]})
            else:
                out.extend(diff(a[k], b[k], f"{path}.{k}", tol, limit - len(out)))
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            out.append({"path": path, "kind": "length", "echo": len(a), "ours": len(b)})
        for i, (x, y) in enumerate(zip(a, b)):
            if len(out) >= limit:
                break
            out.extend(diff(x, y, f"{path}[{i}]", tol, limit - len(out)))
    elif isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        if not math.isclose(float(a), float(b), rel_tol=tol, abs_tol=tol):
            out.append({"path": path, "kind": "value", "echo": a, "ours": b})
    elif a != b:
        out.append({"path": path, "kind": "value", "echo": a, "ours": b})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("echo")
    ap.add_argument("ours")
    ap.add_argument("--focus", default="statements", help="逗号分隔的顶层字段；默认 statements")
    ap.add_argument("--report", default="")
    ap.add_argument("--tol", type=float, default=1e-6)
    args = ap.parse_args()
    ea = json.loads(Path(args.echo).read_text(encoding="utf-8"))
    ob = json.loads(Path(args.ours).read_text(encoding="utf-8"))
    fields = [f.strip() for f in args.focus.split(",") if f.strip()]
    differences = []
    for f in fields:
        differences.extend(diff(ea.get(f), ob.get(f), "$." + f, args.tol))
    report = {"echo": args.echo, "ours": args.ours, "focus": fields, "diff_count": len(differences), "differences": differences[:100]}
    text = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.report:
        Path(args.report).parent.mkdir(parents=True, exist_ok=True)
        Path(args.report).write_text(text, encoding="utf-8")
    print("差异数：", len(differences))
    for d in differences[:10]:
        print(" ", d)
    raise SystemExit(1 if differences else 0)


if __name__ == "__main__":
    main()
