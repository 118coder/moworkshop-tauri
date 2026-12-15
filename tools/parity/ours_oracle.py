#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""摸工坊 oracle（parser 级）：把用例喂给 CLI compile，归一化成 Echo 同构 JSON。

用法：python tools/parity/ours_oracle.py tools/parity/cases/parser_basic.json out.json
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLI = Path(os.environ.get("MW_CLI", r"C:\Users\12290\.cargo-target-mw\debug\moworkshop.exe"))
TMP = ROOT / ".build-tmp"


def echo_type(seg):
    kind = seg.get("kind", "")
    if kind != "place":
        return kind
    m = re.match(r"^<(background|animation|bubble)>", seg.get("raw", ""))
    return m.group(1) if m else "place"


def main():
    case_path = Path(sys.argv[1]).resolve()
    out_path = Path(sys.argv[2]).resolve()
    case = json.loads(case_path.read_text(encoding="utf-8"))
    chars = case.get("chars", [])
    tsv = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n"
    for c in chars:
        tsv += "\t".join(str(c.get(k, default)) for k, default in [
            ("Name", ""), ("Subtype", "default"), ("Animation", "NA"), ("Bubble", "NA"),
            ("Voice", "NA"), ("SpeechRate", 0), ("PitchRate", 0)]) + "\n"
    doc = {"doc": {"rgl": case["rgl"], "media": case.get("media", ""), "chars": tsv}}
    TMP.mkdir(exist_ok=True)
    inp = TMP / ("parity_" + case["id"] + ".json")
    inp.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    raw = subprocess.check_output([str(CLI), "compile", str(inp)], cwd=ROOT, text=True, encoding="utf-8")
    data = json.loads(raw)
    tl = data.get("timeline", {})
    statements = []
    for s in tl.get("segments", []):
        statements.append({"index": int(s.get("line", 0)) - 1, "type": echo_type(s)})
    payload = {
        "case": case["id"],
        "engine": "moworkshop-rust",
        "statements": statements,
        "media": {},
        "config": {"width": tl.get("width"), "height": tl.get("height"), "fps": tl.get("fps")},
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Ours oracle:", out_path, len(statements), "条语句")


if __name__ == "__main__":
    main()
