#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从工作区完整 Echo 源码刷新可入库快照，并可同步写版本锁。

用法：
  python tools/parity/refresh_snapshot.py --write-lock
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path

PARITY = Path(__file__).resolve().parent
ROOT = PARITY.parents[1]
FULL = ROOT / "回声工坊源码参考"
SNAP = PARITY / "echo_snapshot"


def refresh():
    if not FULL.is_dir():
        raise SystemExit("找不到完整 Echo 源码：" + str(FULL))
    core = SNAP / "core"
    if core.exists():
        shutil.rmtree(core)
    core.mkdir(parents=True)
    for p in sorted((FULL / "core").glob("*.py")):
        shutil.copy2(p, core / p.name)
    assets = SNAP / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    src_tpl = FULL / "assets" / "xml_templates"
    dst_tpl = assets / "xml_templates"
    if dst_tpl.exists():
        shutil.rmtree(dst_tpl)
    shutil.copytree(src_tpl, dst_tpl)
    for name in ("voice_volume.tsv", "cover.jpg", "SourceHanSansCN-Regular.otf",
                 "icon.png", "heart.png", "heart_shape.png", "SE_duck.wav", "SE_duck.ogg"):
        shutil.copy2(FULL / "assets" / name, assets / name)
    print("快照已刷新：", SNAP)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write-lock", action="store_true")
    args = ap.parse_args()
    refresh()
    if args.write_lock:
        subprocess.run([sys.executable, "-B", str(PARITY / "verify_lock.py"), "--write"], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
