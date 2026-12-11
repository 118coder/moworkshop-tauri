#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""端到端验收：导出 .rgpj → 打开 → 改名 → 写回（含备份）→ 用原版 Python 再载入。

用法（需先启动 bin/moworkshop-server.exe）：
  py -3 tools/parity/e2e_rgpj.py --project "无限开拓地带-·-第三集" --episode 第三集
"""
import argparse
import json
import os
import shutil
import sys
import tempfile
import types
import urllib.error
import urllib.parse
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True)
    ap.add_argument("--episode", default="剧本")
    ap.add_argument("--old", default="主文本")
    ap.add_argument("--new", default="主文本X")
    ap.add_argument("--type", default="Text")
    args = ap.parse_args()

    tmp = os.path.join(tempfile.gettempdir(), "mw_rgpj_e2e")
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    src = os.path.join(tmp, "工程.rgpj")

    doc = json.loads(
        urllib.request.urlopen(BASE + "/api/project/load?name=" + urllib.parse.quote(args.project)).read()
    )["doc"]
    post("/api/compile", {"doc": doc})
    r = post("/api/export", {"doc": doc, "format": "rgpj", "episode": args.episode})
    if not r.get("ok"):
        print("导出 .rgpj 失败：", r.get("error"))
        return 1
    open(src, "w", encoding="utf-8").write(r["content"])

    d = post("/api/rgpj/open", {"path": src})["doc"]
    rn = post("/api/rename", {"doc": d, "kind": "media", "old": args.old, "new": args.new, "mediaType": args.type})
    if not rn.get("ok"):
        print("改名失败：", rn.get("error"))
        return 1
    d["media"], d["rgl"], d["chars"] = rn["media"], rn["rgl"], rn["chars"]
    d["meta"]["name"] = "写回测试"
    s = post("/api/rgpj/save", {"doc": d})
    ok_save = bool(s.get("ok"))
    backup = s.get("backup", "")
    print("写回:", "OK" if ok_save else "FAIL", "| 备份:", os.path.basename(backup) if backup else "-")
    if not ok_save:
        print("错误：", s.get("error"))
        return 1
    if not os.path.isfile(backup):
        print("备份文件不存在：", backup)
        return 1

    # 用原版 Python 载入写回后的文件
    sys.path.insert(0, SRC)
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

    root = json.load(open(src, encoding="utf-8"))
    ep = next(iter(root["logfile"]))
    cfg = Config(dict_input=root["config"])
    md = MediaDef(dict_input=root["mediadef"])
    ct = CharTable(dict_input=root["chartab"])
    rl = RplGenLog(dict_input=root["logfile"][ep])
    media_text = md.export()
    os.chdir(cwd)

    checks = [
        ("原版 Config 可载入", cfg.Name == "写回测试", cfg.Name),
        ("媒体定义已改名", args.new in md.struct and args.old not in md.struct, args.new),
        ("角色表行数一致", len(ct.struct) == 56, str(len(ct.struct))),
        ("媒体可再解析", True, f"{len(media_text.split(chr(10)))} 行"),
        ("剧本可导出", len(rl.export()) > 1000, f"{len(rl.export().split(chr(10)))} 行"),
        ("备份存在", os.path.isfile(backup), os.path.basename(backup)),
    ]
    try:
        MediaDef(string_input=media_text)
    except Exception as e:
        checks[3] = ("媒体可再解析", False, f"{type(e).__name__}: {e}")

    passed = sum(1 for _, ok, _ in checks if ok)
    print(f"E2E {passed}/{len(checks)}")
    for name, ok, detail in checks:
        print(("  [OK ] " if ok else "  [FAIL] ") + name + (" — " + str(detail) if detail else ""))
    return 0 if passed == len(checks) else 1


if __name__ == "__main__":
    sys.exit(main())
