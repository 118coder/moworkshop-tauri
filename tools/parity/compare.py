#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Rust ↔ Python 原版 parity 对比。

验证三件事：
  1) 原版 Python 能否直接解析 Rust 导出的媒体文本（格式兼容性）
  2) Rust 解析结构 vs Python 黄金结构（字段级差异）
  3) 剧本/角色两侧计数与分类对应

用法：
  py -3 tools/parity/compare.py --base http://127.0.0.1:8787 \
      --golden tools/parity/golden.json
"""
import argparse
import io
import json
import os
import sys
import types
import urllib.parse
import urllib.request
from collections import Counter

SRC = r"E:/网页小工具/摸工坊/回声工坊源码参考"
sys.path.insert(0, SRC)

# nls stub（仅 TTS 用）
if "nls" not in sys.modules:
    _nls = types.ModuleType("nls")
    class _S:
        def __init__(self, *a, **k): pass
        def __getattr__(self, n): return lambda *a, **k: None
    _nls.NlsSpeechSynthesizer = _S
    sys.modules["nls"] = _nls


def get(url, timeout=20):
    return urllib.request.urlopen(url, timeout=timeout).read()


def norm(v):
    if isinstance(v, dict):
        return {str(k): norm(x) for k, x in sorted(v.items())}
    if isinstance(v, (list, tuple)):
        return [norm(x) for x in v]
    if isinstance(v, float):
        return round(v, 4)
    return v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8787")
    ap.add_argument("--golden", required=True)
    args = ap.parse_args()
    base = args.base.rstrip("/")
    # 本脚本会 chdir 到 Python 源码根，先把路径固化为绝对路径
    golden_path = os.path.abspath(args.golden)
    os.chdir(SRC)  # Medias.py import 期按相对路径读模板

    g = json.load(io.open(golden_path, encoding="utf-8"))
    # 基准里记了被测工程：显式载入并编译，不依赖服务端当前 app.last
    # （否则上一次打开过别的 .rgpj 就会让"剧本条数"这类检查串味）
    proj_name = os.path.basename(str(g.get("input", {}).get("project", "")).rstrip("/\\"))
    rust_doc = None
    if proj_name:
        try:
            rust_doc = json.loads(get(base + "/api/project/load?name=" + urllib.parse.quote(proj_name)))["doc"]
        except Exception as e:
            print("  [warn] 载入基准工程失败，回退到 app.last：", e)
    if rust_doc is None:
        rust_doc = json.loads(get(base + "/api/bootstrap"))["doc"]
    _req0 = urllib.request.Request(base + "/api/compile",
        data=json.dumps({"doc": rust_doc}).encode(), headers={"Content-Type": "application/json"})
    urllib.request.urlopen(_req0, timeout=30).read()
    report = {"checks": [], "diffs": []}

    def check(name, ok, detail=""):
        report["checks"].append({"name": name, "ok": bool(ok), "detail": detail})

    # ---------- 1) 格式兼容：原版直接解析 Rust 导出 ----------
    from core.ScriptParser import MediaDef
    export_text = get(base + "/api/media/export").decode("utf-8")
    try:
        md = MediaDef(string_input=export_text)
        py_struct_from_rust = md.parser(export_text)
        check("原版直接解析 Rust 导出", True, f"媒体数={len(py_struct_from_rust)}")
    except Exception as e:
        check("原版直接解析 Rust 导出", False, f"{type(e).__name__}: {e}")
        py_struct_from_rust = {}

    # ---------- 2) 结构对比：Rust /api/media vs Python golden ----------
    rust_media = json.loads(get(base + "/api/media"))["media"]
    rust_map = {m["name"]: {"type": m["type"], **m.get("args", {})} for m in rust_media}
    py_gold = g["media"]["struct"]
    py_noncomment = {k: v for k, v in py_gold.items() if v.get("type") != "comment"}
    rust_noncomment = {k: v for k, v in rust_map.items() if v.get("type") != "comment"}

    check("媒体实体数量一致", len(py_noncomment) == len(rust_noncomment),
          f"python={len(py_noncomment)} rust={len(rust_noncomment)}")
    only_py = sorted(set(py_noncomment) - set(rust_noncomment))
    only_rs = sorted(set(rust_noncomment) - set(py_noncomment))
    check("媒体名称集合一致", not only_py and not only_rs,
          f"仅python={only_py[:5]} 仅rust={only_rs[:5]}")

    field_diffs = {}
    for name in sorted(set(py_noncomment) & set(rust_noncomment)):
        a, b = py_noncomment[name], rust_noncomment[name]
        for k in set(a) | set(b):
            if k == "type":
                continue
            va, vb = norm(a.get(k, "\x00MISSING")), norm(b.get(k, "\x00MISSING"))
            if va != vb:
                field_diffs.setdefault(k, []).append({"name": name, "python": va, "rust": vb})
    total_field_diffs = sum(len(v) for v in field_diffs.values())
    check("媒体字段逐项一致", total_field_diffs == 0, f"差异 {total_field_diffs} 处")
    for k, items in sorted(field_diffs.items(), key=lambda x: -len(x[1])):
        report["diffs"].append({"scope": "media", "field": k, "count": len(items), "samples": items[:3]})

    # ---------- 3) 剧本 / 角色 ----------
    # rust_doc 见开头：已按基准工程载入并编译
    # 与原版 RplGenLog.struct 同口径：结构条目数（含 blank/comment），取编译后的 segments
    _req = urllib.request.Request(base + "/api/compile",
        data=json.dumps({"doc": rust_doc}).encode(), headers={"Content-Type": "application/json"})
    _tl = json.loads(urllib.request.urlopen(_req, timeout=30).read())["timeline"]
    rust_rgl_lines = len(_tl.get("segments") or [])
    py_rgl = g["rgl"]
    check("剧本条数一致", py_rgl["count"] == rust_rgl_lines,
          f"python={py_rgl['count']} rust={rust_rgl_lines}")

    rust_chars = len([l for l in (rust_doc.get("chars") or "").split("\n") if l.strip()])
    py_chars = g["chars"]["count"] + 1  # +表头
    check("角色表行数一致", py_chars == rust_chars, f"python(含表头)={py_chars} rust={rust_chars}")

    # ---------- 4) 更名广播：Rust /api/rename vs Python Boardcast ----------
    bc = g.get("broadcast") or {}
    cases = bc.get("cases") or []
    if cases:
        ok_cases, bad = 0, []
        for cs in cases:
            if cs.get("error"):
                bad.append(f"{cs['type']}:{cs['from']} python 报错 {cs['error'][:60]}")
                continue
            body = {"doc": rust_doc, "kind": "media", "old": cs["from"], "new": cs["to"],
                    "mediaType": cs["type"]}
            req = urllib.request.Request(base + "/api/rename",
                data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
            try:
                r = json.loads(urllib.request.urlopen(req, timeout=30).read())
            except Exception as e:
                bad.append(f"{cs['type']}:{cs['from']} rust 请求失败 {e}")
                continue
            if norm(r.get("counts")) != norm(cs.get("count")):
                bad.append(f"{cs['type']}:{cs['from']} 计数 {r.get('counts')} != {cs.get('count')}")
                continue
            text_diff = []
            if norm(r.get("media")) != norm(cs.get("media")):
                text_diff.append("media")
            if norm(r.get("chars")) != norm(cs.get("chars")):
                text_diff.append("chars")
            if norm(r.get("rgl")) != norm(cs.get("log")):
                text_diff.append("rgl")
            if text_diff:
                bad.append(f"{cs['type']}:{cs['from']} 文本不一致 {text_diff}")
                continue
            ok_cases += 1
        check("更名广播逐用例一致（计数+三段文本）", ok_cases == len(cases),
              f"{ok_cases}/{len(cases)}" + ("" if not bad else " · " + " | ".join(bad[:3])))

    # ---------- 汇总 ----------
    passed = sum(1 for c in report["checks"] if c["ok"])
    print(f"PARITY {passed}/{len(report['checks'])}")
    for c in report["checks"]:
        print(("  [OK ] " if c["ok"] else "  [FAIL] ") + c["name"] + (" — " + c["detail"] if c["detail"] else ""))
    if report["diffs"]:
        print("\n差异明细：")
        for d in report["diffs"]:
            print(f"  {d['scope']}.{d['field']}: {d['count']} 处")
            for s in d["samples"]:
                print(f"     {s['name']!r} python={s['python']!r} rust={s['rust']!r}")

    out = os.path.join(os.path.dirname(golden_path), "parity_report.json")
    with io.open(out, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print("\nreport:", out)
    return 0 if passed == len(report["checks"]) else 1


if __name__ == "__main__":
    sys.exit(main())
