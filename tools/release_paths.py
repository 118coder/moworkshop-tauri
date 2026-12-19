#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""发布目录与测试默认路径定位（浏览器回归/脚本共用）。

优先级：
  1. 环境变量 ``MW_TEST_SERVER`` / ``MW_TEST_FRONTEND``（最高优先级，原样采用）。
  2. ``bin/`` 下最新的 ``摸工坊-*`` 目录：必须同时包含服务可执行文件与 ``frontend/``。
  3. ``default_frontend`` 在前两者都没有时，若仓库自带 ``frontend/`` 则回退到它。

``latest_release_dir`` 的排序是确定性的（数值大者更新）：
  目录名中的日期 (YYYYMMDD) → ``build-manifest.json`` 的 ``cloudRun`` →
  清单/服务可执行文件的最新 mtime → 目录名。

这样同一日期下以云端构建序号区分新旧，不依赖文件系统遍历顺序。
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVER_NAMES = (
    ("moworkshop-server.exe", "moworkshop-server")
    if os.name == "nt"
    else ("moworkshop-server", "moworkshop-server.exe")
)
_DATE_RE = re.compile(r"(20\d{6})")


def _root(root=None) -> Path:
    return Path(root).resolve() if root is not None else ROOT


def server_exe_name() -> str:
    """当前平台优先使用的服务可执行文件名。"""
    return SERVER_NAMES[0]


def _server_binary(directory: Path) -> Path | None:
    for name in SERVER_NAMES:
        candidate = directory / name
        if candidate.is_file():
            return candidate
    return None


def _manifest(directory: Path) -> dict:
    path = directory / "build-manifest.json"
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _cloud_run(directory: Path, manifest: dict) -> int:
    value = manifest.get("cloudRun")
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _name_date(name: str) -> int:
    matches = _DATE_RE.findall(name)
    return int(matches[-1]) if matches else 0


def _mtime_ns(paths) -> int:
    best = 0
    for path in paths:
        try:
            best = max(best, path.stat().st_mtime_ns)
        except OSError:
            pass
    return best


def _sort_key(candidate) -> tuple:
    directory, cloud_run, name_date, mtime_ns = candidate
    return (name_date, cloud_run, mtime_ns, directory.name)


def release_candidates(root=None) -> list[Path]:
    """返回 bin/ 下所有满足条件的 摸工坊-* 目录，按从旧到新排序。"""
    base = _root(root) / "bin"
    if not base.is_dir():
        return []
    found = []
    for directory in base.iterdir():
        if not directory.is_dir() or not directory.name.startswith("摸工坊-"):
            continue
        if not (directory / "frontend").is_dir():
            continue
        server = _server_binary(directory)
        if server is None:
            continue
        manifest = _manifest(directory)
        manifest_path = directory / "build-manifest.json"
        mtime_paths = [server] + ([manifest_path] if manifest_path.is_file() else [])
        found.append(
            (
                directory,
                _cloud_run(directory, manifest),
                _name_date(directory.name),
                _mtime_ns(mtime_paths),
            )
        )
    found.sort(key=_sort_key)
    return [item[0] for item in found]


def latest_release_dir(root=None) -> Path | None:
    """最新可用发布目录；没有则返回 None。"""
    candidates = release_candidates(root)
    return candidates[-1] if candidates else None


def _no_release_message(root: Path) -> str:
    return (
        f"找不到可用的摸工坊发布目录：{root / 'bin'} 下没有同时包含 "
        f"{' / '.join(SERVER_NAMES)} 与 frontend/ 的 摸工坊-* 目录。"
        "请设置 MW_TEST_SERVER / MW_TEST_FRONTEND 指向当前版本，"
        "或先构建/解压发布包到 bin/摸工坊-*。"
    )


def default_server(root=None) -> Path:
    """浏览器/服务回归使用的服务可执行文件路径。"""
    env = os.environ.get("MW_TEST_SERVER")
    if env:
        return Path(env)
    base = _root(root)
    release = latest_release_dir(base)
    if release is None:
        raise FileNotFoundError(_no_release_message(base))
    server = _server_binary(release)
    if server is None:  # defensive; candidates already guarantee it
        raise FileNotFoundError(_no_release_message(base))
    return server


def default_frontend(root=None) -> Path:
    """浏览器/服务回归使用的前端目录路径。"""
    env = os.environ.get("MW_TEST_FRONTEND")
    if env:
        return Path(env)
    base = _root(root)
    env_server = os.environ.get("MW_TEST_SERVER")
    if env_server:
        sibling = Path(env_server).parent / "frontend"
        if sibling.is_dir():
            return sibling
    release = latest_release_dir(base)
    if release is not None:
        return release / "frontend"
    fallback = base / "frontend"
    if fallback.is_dir():
        return fallback
    raise FileNotFoundError(_no_release_message(base))


if __name__ == "__main__":
    rel = latest_release_dir()
    print(f"latest_release_dir = {rel}")
    for func in (default_server, default_frontend):
        try:
            print(f"{func.__name__} = {func()}")
        except FileNotFoundError as exc:
            print(f"{func.__name__} ERROR: {exc}")
