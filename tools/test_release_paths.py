#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""tools/release_paths.py 的回归：选择规则、过滤条件与环境变量优先级。"""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_paths


def make_release(bin_dir, name, server=True, frontend=True, manifest=None):
    directory = bin_dir / name
    directory.mkdir(parents=True)
    if server:
        (directory / release_paths.server_exe_name()).write_bytes(b"exe")
    if frontend:
        (directory / "frontend").mkdir()
        (directory / "frontend" / "index.html").write_text("ok", encoding="utf-8")
    if manifest is not None:
        import json

        (directory / "build-manifest.json").write_text(
            json.dumps(manifest), encoding="utf-8"
        )
    return directory


def main():
    saved = {k: os.environ.get(k) for k in ("MW_TEST_SERVER", "MW_TEST_FRONTEND")}
    try:
        with tempfile.TemporaryDirectory(prefix="mw-release-paths-") as tmp:
            # release_paths 内部会对根目录 resolve()；云端 Windows 临时目录可能是短路径/不同大小写，
            # 这里先 resolve 保持期望路径与实际候选路径一致。
            root = Path(tmp).resolve()
            os.environ.pop("MW_TEST_SERVER", None)
            os.environ.pop("MW_TEST_FRONTEND", None)

            # 没有 bin/ 或没有合格目录时：latest=None，default_* 给出清晰错误。
            assert release_paths.latest_release_dir(root) is None
            try:
                release_paths.default_server(root)
                raise AssertionError("缺少发布目录时应报错")
            except FileNotFoundError as exc:
                assert "MW_TEST_SERVER" in str(exc) and "bin" in str(exc), exc

            bin_dir = root / "bin"
            bin_dir.mkdir()
            make_release(bin_dir, "摸工坊-旧版-20261217", manifest={"cloudRun": 100})
            newer = make_release(
                bin_dir, "摸工坊-新版-20261218", manifest={"cloudRun": 200}
            )
            # 缺服务或缺前端：不参与选择。
            make_release(bin_dir, "摸工坊-缺前端-20261219", server=True, frontend=False)
            make_release(bin_dir, "摸工坊-缺服务-20261219", server=False, frontend=True)
            # 同一天但没有清单：cloudRun=0，仍应排在已有清单的同日构建之后。
            make_release(bin_dir, "摸工坊-无清单-20261218", manifest=None)

            assert release_paths.latest_release_dir(root) == newer, release_paths.release_candidates(root)
            assert release_paths.default_server(root) == newer / release_paths.server_exe_name()
            assert release_paths.default_frontend(root) == newer / "frontend"

            # 更晚日期优先于更早日期，即便 cloudRun 较小（日期是版本命名第一信号）。
            latest = make_release(bin_dir, "摸工坊-更新-20261219", manifest={"cloudRun": 50})
            assert release_paths.latest_release_dir(root) == latest

            # 环境变量最高优先级，且不受发布目录存在与否影响。
            custom_server = root / "custom" / "moworkshop-server.exe"
            custom_front = root / "custom" / "frontend"
            custom_front.mkdir(parents=True)
            custom_server.write_bytes(b"custom")
            os.environ["MW_TEST_SERVER"] = str(custom_server)
            os.environ["MW_TEST_FRONTEND"] = str(custom_front)
            assert release_paths.default_server(root) == custom_server
            assert release_paths.default_frontend(root) == custom_front

            # 仅设 MW_TEST_SERVER 时，前端优先取同目录 frontend。
            os.environ.pop("MW_TEST_FRONTEND", None)
            assert release_paths.default_frontend(root) == custom_front
            print("PASS release_paths: 选择规则/过滤/环境变量优先级/错误提示")
            return 0
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


if __name__ == "__main__":
    sys.exit(main())
