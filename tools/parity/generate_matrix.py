#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""合并 Echo 清单、我方清单、异常登记，生成覆盖矩阵。

输出：docs/parity-matrix.md、tools/parity/parity_matrix.json
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
DOC = ROOT / "docs" / "parity-matrix.md"


def load(name, default):
    p = PARITY / name
    return json.loads(p.read_text(encoding="utf-8")) if p.is_file() else default


def main():
    echo = load("echo_manifest.json", {})
    ours = load("ours_manifest.json", {"terms": {}})
    tests = load("test_map.json", {"items": {}})["items"]
    exceptions = load("parity_exceptions.json", {"items": {}})["items"]
    terms = ours["terms"]
    rows = []

    def add(kind, echo_id, source, term, fallback_refs=None):
        refs = terms.get(term, []) or fallback_refs or []
        status = "exception" if echo_id in exceptions else ("ok" if refs and echo_id in tests else ("needs_test" if refs else "missing"))
        rows.append({
            "echo_id": echo_id,
            "kind": kind,
            "source": source,
            "ours_refs": refs,
            "test_id": tests.get(echo_id, ""),
            "status": status,
            "note": exceptions.get(echo_id, ""),
        })

    for name, meta in echo.get("media_types", {}).items():
        add("media", "media:" + name, meta.get("source", ""), name)
    for name, owners in echo.get("media_params", {}).items():
        add("param", "param:" + name, "ScriptParser.py:type_keyword_position", name)
    for name, locs in echo.get("commands", {}).items():
        add("command", "cmd:" + name, locs[0] if locs else "", name)
    for name, meta in echo.get("regex", {}).items():
        add("regex", "regex:" + name, meta.get("source", ""), name)
    for cname, meta in echo.get("classes", {}).items():
        for mname, mm in meta.get("methods", {}).items():
            add("method", f"method:{cname}.{mname}", mm.get("source", ""), mname)
    for key in echo.get("cmap", {}):
        add("cmap", "cmap:" + key, "Medias.py:MediaObj.cmap", key)

    counts = {}
    for r in rows:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    matrix = {"meta": {"echo_manifest": "tools/parity/echo_manifest.json", "ours_manifest": "tools/parity/ours_manifest.json"}, "counts": counts, "rows": rows}
    (PARITY / "parity_matrix.json").write_text(json.dumps(matrix, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    lines = [
        "# 回声工坊复刻覆盖矩阵",
        "",
        "自动生成，请勿手改。源：`tools/parity/echo_manifest.json`；我方：`tools/parity/ours_manifest.json`。",
        "",
        "状态说明：`ok` = 实现 + 用例齐全；`needs_test` = 找到实现但缺用例；`missing` = 未找到实现；`exception` = 已登记的有意差异。",
        "",
        f"统计：{counts}",
        "",
        "| echo_id | 类型 | Echo 源码 | 我方实现 | 用例 | 状态 |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for r in rows:
        refs = "<br>".join(r["ours_refs"][:3]) if r["ours_refs"] else "-"
        lines.append("| {} | {} | {} | {} | {} | {} |".format(
            r["echo_id"], r["kind"], r["source"] or "-", refs, r["test_id"] or "-", r["status"]))
    DOC.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("已生成", DOC, counts)


if __name__ == "__main__":
    main()
