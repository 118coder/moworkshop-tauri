#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""真·回写验收：拿**原版 .rgpj 原文件**做一次「打开 → 立即写回」，再让原版 Python
分别载入两份文件，逐段比较 mediadef / chartab / logfile / config。

这是「不丢语义」的最强证据：不改一行内容，只走一遍导入导出，结果必须等价。

用法：
  py -3 tools/parity/roundtrip_rgpj.py --rgpj "D:/跑团/无限开拓地带/工程/无限开拓地带 .rgpj" --episode 第三集
"""
import argparse
import json
import os
import shutil
import sys
import tempfile
import types
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8787"
SRC = r"E:/网页小工具/摸工坊/回声工坊源码参考"


def post(path, body):
    req = urllib.request.Request(
        BASE + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}
    )
    try:
        return json.loads(urllib.request.urlopen(req).read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read())


def load_rgpj_module():
    sys.path.insert(0, SRC)
    if "nls" not in sys.modules:
        nls = types.ModuleType("nls")

        class _S:
            def __init__(self, *a, **k):
                pass

            def __getattr__(self, n):
                return lambda *a, **k: None

        nls.NlsSpeechSynthesizer = _S
        sys.modules["nls"] = nls
    cwd = os.getcwd()
    os.chdir(SRC)
    from core.ProjConfig import Config
    from core.ScriptParser import CharTable, MediaDef, RplGenLog

    return cwd, (Config, MediaDef, CharTable, RplGenLog)


def exports(path, episode, mods):
    Config, MediaDef, CharTable, RplGenLog = mods
    root = json.load(open(path, encoding="utf-8"))
    md = MediaDef(dict_input=root["mediadef"])
    ct = CharTable(dict_input=root["chartab"])
    rl = RplGenLog(dict_input=root["logfile"][episode])
    return {
        "config": json.dumps(root["config"], sort_keys=True, ensure_ascii=False),
        "media": md.export(),
        "chars": ct.export().to_csv(sep="\t", index=False),
        "log": rl.export(),
        "episodes": sorted(root["logfile"].keys()),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rgpj", required=True)
    ap.add_argument("--episode", required=True)
    args = ap.parse_args()

    cwd, mods = load_rgpj_module()
    os.chdir(cwd)

    tmp = os.path.join(tempfile.gettempdir(), "mw_rgpj_roundtrip")
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    copy_path = os.path.join(tmp, "原文件.rgpj")
    shutil.copy(args.rgpj, copy_path)

    before = exports(args.rgpj, args.episode, mods)

    d = post("/api/rgpj/open", {"path": copy_path, "episode": args.episode})
    if not d.get("ok"):
        print("打开失败：", d.get("error"))
        return 1
    s = post("/api/rgpj/save", {"doc": d["doc"]})
    if not s.get("ok"):
        print("写回失败：", s.get("error"))
        return 1

    after = exports(copy_path, args.episode, mods)

    checks = []
    for key in ("config", "media", "chars", "log", "episodes"):
        same = before[key] == after[key]
        detail = ""
        if not same:
            a, b = before[key], after[key]
            if isinstance(a, str):
                la, lb = a.split("\n"), b.split("\n")
                diff = next(((i, x, y) for i, (x, y) in enumerate(zip(la, lb)) if x != y), None)
                detail = f"len {len(a)}→{len(b)}" + (f"；首个差异第{diff[0]+1}行 {diff[1]!r} → {diff[2]!r}" if diff else "")
            else:
                detail = f"{a} → {b}"
        checks.append((key, same, detail))

    passed = sum(1 for _, ok, _ in checks if ok)
    print(f"ROUNDTRIP {passed}/{len(checks)}")
    for name, ok, detail in checks:
        print(("  [OK ] " if ok else "  [FAIL] ") + name + (" — " + detail if detail else ""))
    return 0 if passed == len(checks) else 1


if __name__ == "__main__":
    sys.exit(main())
