#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""回声复刻 fuzz：在已验证合法的参数空间内随机组合，跑双端差分。

- 默认跑 200 组；新失败写入 tools/parity/fuzz_failures.json 供人工转回归用例。
- CI 夜间定时跑（parity.yml schedule），任何新失败即红。
- 与手写用例互补：抓组合边界，不抓单个不可能的语法。
用法：python tools/parity/fuzz.py [--n 200] [--seed 42]
"""
import argparse
import json
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
TMP = PARITY / ".fuzz-tmp"
PY = sys.executable
CLI = Path(__import__("os").environ.get(
    "MW_CLI", r"C:\Users\12290\.cargo-target-mw\debug\moworkshop.exe"))

FONT = "'./assets/SourceHanSansCN-Regular.otf'"
ICON = "'./assets/icon.png'"

# 已验证合法的参数取值空间（来自 cases/ 中跑通的用例）。
# 字符串字面量自带引号，bool 用 True/False，元组用 Python tuple。
CHOICES = {
    "Bubble": {
        "filepath": ["'empty'", "'black'", "'white'", "'greenscreen'"],
        "pos": [(0, 0), (100, 200), (-10, 50)],
        "scale": [0.5, 1.0, 2.0],
        "line_distance": [1.0, 1.5, 1.8],
        "line_num_est": [1, 4, 5],
        "align": ["'left'", "'center'", "'right'"],
        "vertical_align": ["'top'", "'center'", "'bottom'"],
    },
    "Animation": {
        "filepath": [ICON], "scale": [0.5, 1.0, 1.4],
        "pos": [(0, 0), (349, 120)], "tick": [1, 2], "loop": ["True", "False"],
    },
    "Background": {"filepath": ["'black'", "'white'", "'greenscreen'", "'notetext'"]},
    "Text": {
        "fontfile": [FONT], "fontsize": [30, 40, 55],
        "color": [(0, 0, 0, 255), (255, 0, 0, 255)], "line_limit": [5, 20, 38],
    },
}
CHARS = [{"Name": "KP", "Subtype": "default", "Animation": "NA", "Bubble": "NA",
          "Voice": "NA", "SpeechRate": 0, "PitchRate": 0}]


def fmt(v):
    if isinstance(v, tuple):
        return "(" + ",".join(str(x) for x in v) + ")"
    if isinstance(v, list):
        return "[" + ",".join(fmt(x) for x in v) + "]"
    return str(v)


def gen_case(rng, i):
    lines, focus = [], ["media_defs"]
    # 随机选 2~4 个媒体定义
    classes = rng.sample(list(CHOICES), k=rng.randint(2, 4))
    for cls in classes:
        keys = list(CHOICES[cls])
        chosen = rng.sample(keys, k=rng.randint(1, len(keys)))
        args = ",".join(f"{k}={fmt(rng.choice(CHOICES[cls][k]))}" for k in chosen)
        lines.append(f"m{i}_{cls} = {cls}({args})")
    return {"id": f"fuzz_{i}", "rgl": "[KP]:你好\n", "media": "\n".join(lines) + "\n",
            "chars": CHARS, "focus": focus}


def run_oracle(script, case, out):
    p = subprocess.run([PY, "-B", str(PARITY / script), str(case), str(out)],
                       cwd=ROOT, text=True, encoding="utf-8", errors="replace", capture_output=True,
                       env={"MW_CLI": str(CLI)} | __import__("os").environ)
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()
    rng = random.Random(args.seed)
    TMP.mkdir(exist_ok=True)
    failures = []
    ran = 0
    for i in range(args.n):
        case = gen_case(rng, i)
        cf = TMP / f"fuzz_{i}.json"
        cf.write_text(json.dumps(case, ensure_ascii=False), encoding="utf-8")
        eo, oo = TMP / f"fuzz_{i}.echo.json", TMP / f"fuzz_{i}.ours.json"
        pe = run_oracle("echo_oracle.py", cf, eo)
        if pe.returncode:
            continue  # 语法非法的组合跳过（不属于复刻差异）
        po = run_oracle("ours_oracle.py", cf, oo)
        if po.returncode:
            failures.append({"case": case, "reason": "ours_oracle_failed", "stderr": po.stderr[-300:]})
            continue
        pd = subprocess.run(
            [PY, "-B", str(PARITY / "parity_diff.py"), str(eo), str(oo),
             "--focus", "media_defs"], cwd=ROOT, text=True, encoding="utf-8", capture_output=True)
        ran += 1
        if pd.returncode:
            failures.append({"case": case, "reason": "diff", "differences": pd.stdout[-600:]})
    out = PARITY / "fuzz_failures.json"
    out.write_text(json.dumps({"n": args.n, "ran": ran, "seed": args.seed,
                               "failures": failures}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"fuzz 生成 {args.n} 组，有效 {ran} 组，失败 {len(failures)} 组")
    for f in failures[:5]:
        print("  失败:", f["case"]["id"], f["reason"])
    # 清理临时目录（不留缓存）
    for p in TMP.glob("*"):
        p.unlink()
    TMP.rmdir()
    raise SystemExit(1 if failures else 0)


if __name__ == "__main__":
    main()
