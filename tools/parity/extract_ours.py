#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""扫描摸工坊源码，生成与 Echo 清单对齐的能力清单。

输出：tools/parity/ours_manifest.json
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
SCAN_GLOBS = [
    "crates/kernel/src/**/*.rs",
    "crates/server/src/**/*.rs",
    "frontend/js/*.js",
]
OVERRIDES = PARITY / "mapping_overrides.json"


def sources():
    out = []
    for g in SCAN_GLOBS:
        for p in sorted(ROOT.glob(g)):
            out.append((p.relative_to(ROOT).as_posix(), p.read_text(encoding="utf-8", errors="ignore")))
    return out


def find(term, srcs, limit=3):
    pat = re.compile(r"(?<![A-Za-z0-9_])" + re.escape(term) + r"(?![A-Za-z0-9_])")
    hits = []
    for rel, text in srcs:
        for i, line in enumerate(text.splitlines(), 1):
            if pat.search(line):
                hits.append(f"{rel}:{i}")
                if len(hits) >= limit:
                    return hits
    return hits


def main():
    echo = json.loads((PARITY / "echo_manifest.json").read_text(encoding="utf-8"))
    override = json.loads(OVERRIDES.read_text(encoding="utf-8")) if OVERRIDES.is_file() else {}
    srcs = sources()
    terms = set()
    terms.update(echo.get("media_types", {}).keys())
    terms.update(echo.get("media_params", {}).keys())
    terms.update(echo.get("commands", {}).keys())
    terms.update(echo.get("regex", {}).keys())
    terms.update(echo.get("classes", {}).keys())
    terms.update(echo.get("cmap", {}).keys())
    for c in echo.get("classes", {}).values():
        terms.update(c.get("methods", {}).keys())
    result = {"meta": {"scan_globs": SCAN_GLOBS}, "terms": {}}
    for t in sorted(terms):
        refs = override.get(t, []) or find(t, srcs)
        result["terms"][t] = refs
    out = PARITY / "ours_manifest.json"
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    found = sum(1 for v in result["terms"].values() if v)
    print("已生成", out, "命中", found, "/", len(result["terms"]))


if __name__ == "__main__":
    main()
