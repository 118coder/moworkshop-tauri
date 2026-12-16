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

    # 验收第 3 条：例外 100% 有理由和责任人。
    # 理由 = parity_exceptions.json 每条非空字符串（或 dict.note）；
    # 责任人 = docs/parity-exceptions.md 集中声明（需含"责任人"字样）。
    exc_path = PARITY / "parity_exceptions.json"
    doc_path = PARITY.parents[1] / "docs" / "parity-exceptions.md"
    exc_bad = []
    if exc_path.is_file():
        items = json.loads(exc_path.read_text(encoding="utf-8")).get("items", {})
        for key, val in items.items():
            note = val if isinstance(val, str) else (val.get("note") if isinstance(val, dict) else "")
            if not note or not str(note).strip():
                exc_bad.append(key)
    exc_owner_ok = bool(
        doc_path.is_file() and "责任人：" in doc_path.read_text(encoding="utf-8"))
    if exc_bad:
        print(f"[FAIL] {len(exc_bad)} 条例外缺理由：{exc_bad[:5]}")
    if not exc_owner_ok:
        print(f"[FAIL] 例外文档未声明责任人：{doc_path}")
    if args.strict and (exc_bad or not exc_owner_ok):
        raise SystemExit(1)

    if missing or (args.strict and needs_test):
        raise SystemExit(1)
    print("[OK] 覆盖矩阵门禁通过" + ("（严格）" if args.strict else "（非严格，needs_test 仅告警）"))
    if args.strict:
        print(f"[OK] 例外理由 {exc_path.name} + 责任人 docs/parity-exceptions.md 校验通过")


if __name__ == "__main__":
    main()
