#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把仓库里的 moworkshop-maintenance 技能镜像到用户技能目录。

用法：
  py -3 -B tools/sync_skill.py          # 同步（只替换目标 moworkshop-maintenance 目录）
  py -3 -B tools/sync_skill.py --check  # 只校验；不一致时退出码 1

源：仓库 ``skills/moworkshop-maintenance/``
目标：``<用户主目录>/.agents/skills/moworkshop-maintenance/``
（Windows 即 ``C:\\Users\\<用户>\\.agents\\skills\\moworkshop-maintenance``）。

同步时先在同级临时目录组装并逐字节校验，再替换目标目录；不触碰目标技能目录之外的
任何文件。``--check`` 不写磁盘。
"""
from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILL_NAME = "moworkshop-maintenance"
DEFAULT_SOURCE = ROOT / "skills" / SKILL_NAME
DEFAULT_TARGET = Path.home() / ".agents" / "skills" / SKILL_NAME
IGNORED_PARTS = {"__pycache__", ".DS_Store"}


def _is_ignored(relative: Path) -> bool:
    return any(part in IGNORED_PARTS for part in relative.parts)


def snapshot(root: Path) -> dict[str, bytes]:
    """读取目录下所有文件的相对路径 -> 内容。"""
    files: dict[str, bytes] = {}
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(root)
        if _is_ignored(relative):
            continue
        files[relative.as_posix()] = path.read_bytes()
    return files


def compare(source: Path, target: Path) -> dict:
    """比较源与目标；返回差异摘要，不写磁盘。"""
    src = snapshot(source)
    if not target.is_dir():
        return {
            "identical": False,
            "missing_target": True,
            "missing": sorted(src),
            "extra": [],
            "changed": [],
            "source_files": len(src),
            "source_bytes": sum(len(v) for v in src.values()),
            "target_files": 0,
        }
    tgt = snapshot(target)
    missing = sorted(set(src) - set(tgt))
    extra = sorted(set(tgt) - set(src))
    changed = sorted(k for k in set(src) & set(tgt) if src[k] != tgt[k])
    return {
        "identical": not missing and not extra and not changed,
        "missing_target": False,
        "missing": missing,
        "extra": extra,
        "changed": changed,
        "source_files": len(src),
        "source_bytes": sum(len(v) for v in src.values()),
        "target_files": len(tgt),
    }


def _validate_target(target: Path) -> None:
    if target.name != SKILL_NAME:
        raise SystemExit(
            f"拒绝操作：目标目录名必须是 {SKILL_NAME}，实际为 {target.name}（{target}）"
        )


def _remove_path(path: Path) -> None:
    if path.is_symlink() or path.is_file():
        path.unlink()
    elif path.is_dir():
        shutil.rmtree(path)


def _print_diff(diff: dict, source: Path, target: Path, limit: int = 40) -> None:
    print(f"源:   {source}")
    print(f"目标: {target}")
    if diff["missing_target"]:
        print(f"[DIFF] 目标目录不存在，缺少 {len(diff['missing'])} 个文件")
        for name in diff["missing"][:limit]:
            print(f"  - {name}")
        return
    print(
        "[DIFF] 文件不一致："
        f"缺少 {len(diff['missing'])}，多余 {len(diff['extra'])}，内容不同 {len(diff['changed'])}"
    )
    for label, key in (("缺少", "missing"), ("多余", "extra"), ("不同", "changed")):
        for name in diff[key][:limit]:
            print(f"  {label} {name}")
        if len(diff[key]) > limit:
            print(f"  ... 其余 {len(diff[key]) - limit} 项未列出")


def sync(source: Path, target: Path) -> dict:
    """安全镜像 source -> target（仅替换 target 这一个目录）。"""
    source = source.resolve()
    target = target.resolve()
    _validate_target(target)
    if not source.is_dir():
        raise SystemExit(f"找不到技能源目录：{source}")
    if source == target:
        raise SystemExit("源目录与目标目录相同，无需同步")

    before = compare(source, target)
    if before["identical"]:
        return {"changed": False, "before": before, "files": before["source_files"],
                "bytes": before["source_bytes"]}

    target.parent.mkdir(parents=True, exist_ok=True)
    stage = target.parent / f".{SKILL_NAME}.sync-{os.getpid()}"
    backup = target.parent / f".{SKILL_NAME}.previous"
    if stage.exists() or stage.is_symlink():
        _remove_path(stage)
    if backup.exists() or backup.is_symlink():
        _remove_path(backup)

    shutil.copytree(
        source,
        stage,
        ignore=shutil.ignore_patterns(*IGNORED_PARTS),
    )
    staged = compare(source, stage)
    if not staged["identical"]:
        shutil.rmtree(stage, ignore_errors=True)
        raise SystemExit("同步前校验失败：临时副本与源目录不一致，目标未改动")

    moved_old = False
    try:
        if target.exists():
            target.rename(backup)
            moved_old = True
        stage.rename(target)
    except Exception:
        if moved_old and backup.exists() and not target.exists():
            backup.rename(target)
        if stage.exists() or stage.is_symlink():
            _remove_path(stage)
        raise
    else:
        if moved_old and (backup.exists() or backup.is_symlink()):
            _remove_path(backup)
    return {
        "changed": True,
        "before": before,
        "files": before["source_files"],
        "bytes": before["source_bytes"],
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="只校验是否一致；不一致返回退出码 1")
    parser.add_argument("--source", default=str(DEFAULT_SOURCE), help=argparse.SUPPRESS)
    parser.add_argument("--target", default=str(DEFAULT_TARGET), help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    source = Path(args.source)
    target = Path(args.target)
    if not source.is_dir():
        print(f"[FAIL] 找不到技能源目录：{source}", file=sys.stderr)
        return 2

    if args.check:
        diff = compare(source, target)
        if diff["identical"]:
            print(f"[OK] 技能镜像一致：{target}（{diff['source_files']} 个文件）")
            return 0
        _print_diff(diff, source, target)
        print("运行 py -3 -B tools/sync_skill.py 可同步。")
        return 1

    result = sync(source, target)
    if not result["changed"]:
        print(f"[OK] 已是最新，无需复制：{target}（{result['files']} 个文件）")
        return 0
    before = result["before"]
    print(f"[OK] 已同步技能镜像：{source} -> {target}")
    if before["missing_target"]:
        print(f"  新建目录：{result['files']} 个文件，{result['bytes']} 字节")
    else:
        print(
            f"  新增 {len(before['missing'])}，更新 {len(before['changed'])}，"
            f"删除 {len(before['extra'])}；现有 {result['files']} 个文件，{result['bytes']} 字节"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
