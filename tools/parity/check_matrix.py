#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""覆盖矩阵门禁：默认拒绝 missing；--strict 时连 needs_test 也拒绝。"""
import argparse
import json
from pathlib import Path

PARITY = Path(__file__).resolve().parent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--strict", action="store_true", help="没有用例也算失败")
    args = ap.parse_args()
    data = json.loads((PARITY / "parity_matrix.json").read_text(encoding="utf-8"))
    counts = data.get("counts", {})
    missing = counts.get("missing", 0)
    needs_test = counts.get("needs_test", 0)
    print("覆盖矩阵：", counts)
    if missing:
        print(f"[FAIL] {missing} 项没有找到任何实现入口")
    if args.strict and needs_test:
        print(f"[FAIL] {needs_test} 项找到实现但没有用例")
    if missing or (args.strict and needs_test):
        raise SystemExit(1)
    print("[OK] 覆盖矩阵门禁通过" + ("（严格）" if args.strict else "（非严格，needs_test 仅告警）"))


if __name__ == "__main__":
    main()
