#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""锁定回声工坊源码参考版本：计算/校验全量源码与资源哈希。

用法：
  python tools/parity/verify_lock.py --write
  python tools/parity/verify_lock.py
"""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = Path(__file__).resolve().parent / "echo_snapshot"
LOCK = Path(__file__).resolve().parent / "echo_source.lock"
EXCLUDE_DIRS = {"__pycache__", ".git", ".idea", ".vscode"}
EXCLUDE_SUFFIX = {".pyc", ".pyo", ".tmp", ".log"}


def digest():
    files = []
    for p in sorted(SOURCE.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(SOURCE).as_posix()
        if any(part in EXCLUDE_DIRS for part in p.relative_to(SOURCE).parts):
            continue
        if p.suffix.lower() in EXCLUDE_SUFFIX:
            continue
        files.append((rel, p))
    h = hashlib.sha256()
    for rel, p in files:
        h.update(rel.encode("utf-8"))
        h.update(b"\0")
        # GitHub API/不同平台 checkout 会规范化 CRLF；锁按 LF 归一化后再哈希。
        h.update(p.read_bytes().replace(b"\r\n", b"\n"))
        h.update(b"\0")
    return h.hexdigest(), len(files)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true", help="写入当前哈希到 lock 文件")
    args = ap.parse_args()
    sha, count = digest()
    if args.write:
        LOCK.write_text(json.dumps({
            "source_root": "tools/parity/echo_snapshot",
            "locked_at": "2026-12-16",
            "sha256": sha,
            "file_count": count,
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("已写入", LOCK, count, "个文件", sha)
        return
    if not LOCK.is_file():
        raise SystemExit("缺少 echo_source.lock，请先 --write")
    data = json.loads(LOCK.read_text(encoding="utf-8"))
    if data.get("sha256") != sha or data.get("file_count") != count:
        raise SystemExit(f"Echo 源码版本变化：lock={data.get('sha256')}/{data.get('file_count')} current={sha}/{count}")
    print("Echo 源码版本一致：", count, "个文件", sha)


if __name__ == "__main__":
    main()
