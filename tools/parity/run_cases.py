#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""批量跑 Echo ↔ 摸工坊 结构化差分用例。

用法：python tools/parity/run_cases.py
"""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
CASES = sorted((PARITY / "cases").glob("*.json"))
GOLDEN = PARITY / "golden"
PY = sys.executable


def run(cmd):
    p = subprocess.run(cmd, cwd=ROOT, text=True, encoding="utf-8", errors="replace", capture_output=True)
    if p.returncode != 0:
        print(p.stdout[-1500:])
        print(p.stderr[-1500:])
        raise SystemExit(f"命令失败：{' '.join(cmd)}")
    return p.stdout.strip()


def main():
    GOLDEN.mkdir(exist_ok=True)
    summary = []
    failed = 0
    for case in CASES:
        case_data = json.loads(case.read_text(encoding="utf-8"))
        cid = case_data["id"]
        focus = ",".join(case_data.get("focus", ["media_defs", "statements"]))
        echo_out = GOLDEN / (cid + ".echo.json")
        ours_out = GOLDEN / (cid + ".ours.json")
        report = GOLDEN / (cid + ".report.json")
        print("==", cid, "focus", focus)
        print(run([PY, "-B", str(PARITY / "echo_oracle.py"), str(case), str(echo_out)]))
        print(run([PY, "-B", str(PARITY / "ours_oracle.py"), str(case), str(ours_out)]))
        p = subprocess.run(
            [PY, "-B", str(PARITY / "parity_diff.py"), str(echo_out), str(ours_out),
             "--focus", focus, "--report", str(report)],
            cwd=ROOT, text=True, encoding="utf-8", capture_output=True)
        print(p.stdout.strip())
        if p.returncode:
            print(p.stderr[-1000:])
            failed += 1
        summary.append({"case": cid, "ok": p.returncode == 0, "focus": focus, "report": str(report.relative_to(ROOT))})
    (GOLDEN / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\n用例 {len(summary)} 个，失败 {failed} 个")
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
