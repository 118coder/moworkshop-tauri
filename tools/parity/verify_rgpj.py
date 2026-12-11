#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用**原版 Python** 打开 Rust 导出的 .rgpj，并把三件套重新导出，与黄金基准逐字符比对。

这是「.rgpj 回写」唯一可信的验收方式：能打开 + 导出一致，才说明写出的文件原版真的能用。

用法：
  py -3 tools/parity/verify_rgpj.py --rgpj tools/parity/_rgpj_from_rust.rgpj \
      --golden tools/parity/golden.json
"""
import argparse
import io
import json
import os
import sys
import types

ORIG_CWD = os.getcwd()  # chdir 前记住调用者目录
SRC = r"E:/网页小工具/摸工坊/回声工坊源码参考"
sys.path.insert(0, SRC)

if "nls" not in sys.modules:
    _nls = types.ModuleType("nls")

    class _S:
        def __init__(self, *a, **k):
            pass

        def __getattr__(self, n):
            return lambda *a, **k: None

    _nls.NlsSpeechSynthesizer = _S
    sys.modules["nls"] = _nls

os.chdir(SRC)  # Medias.py 需要相对路径的资源


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rgpj", required=True)
    ap.add_argument("--golden", required=True)
    args = ap.parse_args()
    rgpj_path = os.path.join(ORIG_CWD, args.rgpj) if not os.path.isabs(args.rgpj) else args.rgpj
    golden_path = os.path.join(ORIG_CWD, args.golden) if not os.path.isabs(args.golden) else args.golden

    from core.ScriptParser import MediaDef, CharTable, RplGenLog
    from core.ProjConfig import Config

    g = json.load(io.open(golden_path, encoding="utf-8"))
    root = json.load(io.open(rgpj_path, encoding="utf-8"))
    checks = []

    def check(name, ok, detail=""):
        checks.append((name, bool(ok), detail))

    # 0) 顶层四块齐全
    for key in ("config", "mediadef", "chartab", "logfile"):
        check(f"顶层有 {key}", key in root, "" if key in root else "缺失")

    # 1) config 能被原版 Config 载入
    try:
        cfg = Config(dict_input=root["config"])
        check("Config 可载入", True, f"Name={cfg.Name} {cfg.Width}x{cfg.Height}@{cfg.frame_rate}")
    except Exception as e:
        check("Config 可载入", False, f"{type(e).__name__}: {e}")

    # 2) mediadef 导出与原版一致
    try:
        md = MediaDef(dict_input=root["mediadef"])
        media_text = md.export()
        expect = g["media"]["export"]
        check("mediadef 导出一致", media_text == expect,
              f"len {len(media_text)} vs {len(expect)}")
        if media_text != expect:
            for i, (a, b) in enumerate(zip(media_text.split("\n"), expect.split("\n"))):
                if a != b:
                    check("首个媒体差异行", False, f"第{i+1}行 rust={a!r} py={b!r}")
                    break
    except Exception as e:
        check("mediadef 导出一致", False, f"{type(e).__name__}: {e}")

    # 3) chartab 导出与原版一致
    try:
        ct = CharTable(dict_input=root["chartab"])
        chars_text = ct.export().to_csv(sep="\t", index=False)
        expect = g["broadcast"]["cases"][0]["chars"]
        check("chartab 导出一致", chars_text == expect,
              f"len {len(chars_text)} vs {len(expect)}")
    except Exception as e:
        check("chartab 导出一致", False, f"{type(e).__name__}: {e}")

    # 4) logfile 当前集导出与原版一致
    try:
        ep = next(iter(root["logfile"]))
        rl = RplGenLog(dict_input=root["logfile"][ep])
        log_text = rl.export()
        expect = g["rgl"]["export"]
        check("logfile 导出一致", log_text == expect,
              f"集名={ep} len {len(log_text)} vs {len(expect)}")
        if log_text != expect:
            for i, (a, b) in enumerate(zip(log_text.split("\n"), expect.split("\n"))):
                if a != b:
                    check("首个剧本差异行", False, f"第{i+1}行 rust={a!r} py={b!r}")
                    break
    except Exception as e:
        check("logfile 导出一致", False, f"{type(e).__name__}: {e}")

    passed = sum(1 for _, ok, _ in checks if ok)
    print(f"RGPJ {passed}/{len(checks)}")
    for name, ok, detail in checks:
        print(("  [OK ] " if ok else "  [FAIL] ") + name + (" — " + detail if detail else ""))
    return 0 if passed == len(checks) else 1


if __name__ == "__main__":
    sys.exit(main())
