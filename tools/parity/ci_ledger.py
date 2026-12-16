#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CI 内合并当天 fuzz 结果进台账（不依赖网络/API）。

由 parity.yml 在 fuzz 步骤之后调用：读取本次 run 生成的 fuzz_failures.json
（含 date / seed / n / ran / failures），按日期去重合并进 checkout 出来的
fuzz_ledger.json，重算连续全绿天数。若内容有变化则打印 CHANGED=1，供
workflow 决定是否 git commit/push（用 GITHUB_TOKEN，不依赖本地机器）。

用法：python -B tools/parity/ci_ledger.py
"""
import datetime
import json
from pathlib import Path

PARITY = Path(__file__).resolve().parent
FAILURES = PARITY / "fuzz_failures.json"
LEDGER = PARITY / "fuzz_ledger.json"


def consecutive_ok_streak(days):
    from datetime import date
    ds = sorted({date.fromisoformat(d) for d in days})
    if not ds:
        return []
    streak = [ds[-1]]
    for d in reversed(ds[:-1]):
        if (streak[-1] - d).days == 1:
            streak.append(d)
        else:
            break
    return [d.isoformat() for d in reversed(streak)]


def main():
    if not FAILURES.is_file():
        print("ci_ledger: 无 fuzz_failures.json，跳过")
        return 0
    fuzz = json.loads(FAILURES.read_text(encoding="utf-8"))
    date = fuzz.get("date")
    if not date:
        print("ci_ledger: fuzz_failures.json 缺 date 字段，跳过")
        return 0

    before = LEDGER.read_text(encoding="utf-8") if LEDGER.is_file() else "{}"
    ledger = json.loads(before)
    runs = [r for r in ledger.get("runs", []) if r.get("date") != date]
    runs.append({
        "date": date,
        "seed": fuzz.get("seed"),
        "n": fuzz.get("n"),
        "ran": fuzz.get("ran"),
        "failures": len(fuzz.get("failures", [])),
        "ok": not fuzz.get("failures"),
    })
    runs.sort(key=lambda r: r["date"])
    ok_days = sorted({r["date"] for r in runs if r["ok"]})
    streak = consecutive_ok_streak(ok_days)
    result = {
        "runs": runs,
        "consecutive_ok_days": len(streak),
        "ok_days": ok_days,
        "note": "每天至少一次 fuzz 全绿即记一天；连续 7 天满足验收第 4 条。",
    }
    after = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    changed = after != before
    LEDGER.write_text(after, encoding="utf-8")
    print(f"ci_ledger: {date} ok={not fuzz.get('failures')} "
          f"连续全绿 {len(streak)} 天 CHANGED={1 if changed else 0}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
