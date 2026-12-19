#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 全栈统一构建与校验入口
------------------------------------------------------------
解决 Windows 中文路径下 MinGW ld 链接失败问题（自动使用纯 ASCII
CARGO_TARGET_DIR），并将 Rust Clippy/单测、JS 语法检查、皮肤登记与契约检查、
可选的真实服务与无头浏览器回归统一到一条命令。

用法：
  python tools/check.py                    # 静态 + Rust clippy + 单元测试（快）
  python tools/check.py --live             # 额外启动临时服务跑前端 20 项自检、接口与审计
  python tools/check.py --build-server     # 重新编译 moworkshop-server 并同步到 bin/
  python tools/check.py --audit-skin echo  # 只跑指定皮肤的实时视觉审计
"""
import argparse
import glob
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SKINS_DIR = ROOT / "frontend" / "skins"
TOOLS_SKIN = ROOT / "tools" / "ui_skin"

sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_paths


def ascii_env():
    env = os.environ.copy()
    path_sep = ";" if os.name == "nt" else ":"
    extra_paths = []
    cargo_bin = Path.home() / ".cargo" / "bin"
    if cargo_bin.is_dir():
        extra_paths.append(str(cargo_bin))
    if os.name == "nt":
        for candidate in (
            Path("C:/mingw64/mingw64/bin"),
            Path("C:/mingw64/bin"),
            Path("C:/msys64/mingw64/bin"),
        ):
            if (candidate / "dlltool.exe").is_file():
                extra_paths.append(str(candidate))
                break
    cur_path = env.get("PATH", "")
    for p in reversed(extra_paths):
        if p not in cur_path:
            cur_path = p + path_sep + cur_path
    env["PATH"] = cur_path
    # Windows GNU ld 对含非 ASCII 路径的 target/ 目录经常找不到中间 .o；自动落在纯 ASCII 路径。
    if not env.get("CARGO_TARGET_DIR") and not str(ROOT).isascii():
        warm = Path.home() / ".cargo-target-mw"
        local_app = env.get("LOCALAPPDATA")
        candidate = (
            warm
            if warm.is_dir() and str(warm).isascii()
            else Path(local_app) / "moworkshop-target"
            if local_app and local_app.isascii()
            else warm
        )
        if not str(candidate).isascii():
            candidate = Path("C:/moworkshop-target") if os.name == "nt" else Path("/tmp/moworkshop-target")
        candidate.mkdir(parents=True, exist_ok=True)
        env["CARGO_TARGET_DIR"] = str(candidate)
    return env


def run_step(title, cmd, env=None, cwd=ROOT):
    print(f"\n==> {title}")
    resolved = shutil.which(cmd[0], path=(env or os.environ).get("PATH"))
    actual = [resolved or cmd[0], *cmd[1:]]
    r = subprocess.run(actual, cwd=cwd, env=env)
    if r.returncode != 0:
        raise SystemExit(f"[FAIL] {title}（退出码 {r.returncode}）")
    print(f"[PASS] {title}")


def check_js_syntax():
    files = sorted(str(p) for p in (ROOT / "frontend" / "js").rglob("*.js"))
    for path in files:
        r = subprocess.run(["node", "--check", path], cwd=ROOT, capture_output=True, text=True)
        if r.returncode != 0:
            print(r.stdout + r.stderr)
            raise SystemExit(f"[FAIL] JS 语法检查失败：{os.path.relpath(path, ROOT)}")
    print(f"[PASS] JS 语法检查（{len(files)} 个脚本，含 shared/domain/infra/features 子目录）")


def list_skins():
    skins = []
    for meta in sorted(SKINS_DIR.glob("*/skin.json")):
        if meta.parent.name.startswith("_"):
            continue
        data = json.loads(meta.read_text(encoding="utf-8"))
        skins.append((data["id"], data.get("schemes", ["light"])))
    return skins


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def resolve_live_server():
    """--live/--audit-skin 的默认服务：优先 MW_TEST_SERVER，其次最新 bin/摸工坊-* 发布目录。"""
    try:
        return release_paths.default_server(ROOT)
    except FileNotFoundError as exc:
        exe_name = "moworkshop-server.exe" if os.name == "nt" else "moworkshop-server"
        fallback = ROOT / "bin" / exe_name
        if fallback.is_file():
            print(f"[WARN] {exc}；改用 {fallback}")
            return fallback
        raise SystemExit(f"[FAIL] {exc}")


def build_server(env, release=False):
    args = ["cargo", "build", "-p", "moworkshop-server"]
    if release:
        args.append("--release")
    run_step("编译 moworkshop-server", args, env=env)
    tdir = Path(env.get("CARGO_TARGET_DIR") or (ROOT / "target"))
    profile = "release" if release else "debug"
    exe_name = "moworkshop-server.exe" if os.name == "nt" else "moworkshop-server"
    built = tdir / profile / exe_name
    if not built.is_file():
        raise SystemExit(f"[FAIL] 未找到编译产物：{built}")
    bin_dir = ROOT / "bin"
    bin_dir.mkdir(exist_ok=True)
    shutil.copy2(built, bin_dir / exe_name)
    print(f"[PASS] 已更新 {bin_dir / exe_name}")
    return bin_dir / exe_name


def run_live_suite(server_exe, env, audit_skin="", audit_theme="", audit_only=""):
    if not server_exe.is_file():
        raise SystemExit(f"[FAIL] 找不到服务程序：{server_exe}（可加 --build-server 编译）")
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="mw_check_") as tmp:
        proj = Path(tmp) / "projects"
        shutil.copytree(ROOT / "projects", proj)
        cmd = [str(server_exe), "--port", str(port), "--frontend", str(ROOT / "frontend"), "--projects", str(proj)]
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        proc = subprocess.Popen(cmd, cwd=ROOT, creationflags=flags)
        try:
            for _ in range(80):
                if proc.poll() is not None:
                    raise SystemExit("[FAIL] 临时测试服务提前退出")
                try:
                    with urlopen(f"{base}/api/health", timeout=1) as r:
                        if json.load(r).get("ok"):
                            break
                except OSError:
                    time.sleep(0.15)
            else:
                raise SystemExit("[FAIL] 临时测试服务超时未就绪")

            if audit_skin:
                schemes = [audit_theme] if audit_theme else next((sc for sid, sc in list_skins() if sid == audit_skin), ["light", "dark"])
                for theme in schemes:
                    extra = ["--only", audit_only] if audit_only else []
                    run_step(
                        f"视觉审计 ({audit_skin}/{theme})",
                        [sys.executable, "-u", "-B", str(TOOLS_SKIN / "ui_audit.py"), "--base", base, "--live", "--skin", audit_skin, "--theme", theme, *extra],
                        env=env,
                    )
                return

            run_step("无头功能自检 (ui_test.py)", [sys.executable, "-u", "-B", "tools/ui_test.py", "--base", base], env=env)
            run_step("中文指令回归 (test_command_zh.mjs)", ["node", "tools/test_command_zh.mjs", str(port)], env=env)
            run_step("剧本双向互转回归 (script_roundtrip.py)", [sys.executable, "-u", "-B", "tools/script_roundtrip.py", "--port", str(port)], env=env)
            for sid, schemes in list_skins():
                for theme in schemes:
                    run_step(
                        f"桌面视角视觉审计 ({sid}/{theme})",
                        [sys.executable, "-u", "-B", str(TOOLS_SKIN / "ui_audit.py"), "--base", base, "--live", "--skin", sid, "--theme", theme],
                        env=env,
                    )
            run_step("无障碍与动态检查 (ui_a11y.py)", [sys.executable, "-u", "-B", str(TOOLS_SKIN / "ui_a11y.py"), "--base", base], env=env)
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()
            profile = ROOT / ".ui-test-profile"
            if profile.exists():
                shutil.rmtree(profile, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser(description="摸工坊统一构建与质量门禁脚本")
    ap.add_argument("--no-clippy", action="store_true", help="跳过 cargo clippy")
    ap.add_argument("--no-tests", action="store_true", help="跳过 Rust 单元测试")
    ap.add_argument("--build-server", action="store_true", help="编译 moworkshop-server 并同步到 bin/")
    ap.add_argument("--release", action="store_true", help="配合 --build-server 使用 release 优化")
    ap.add_argument("--live", action="store_true", help="运行临时服务与全皮肤无头浏览器回归")
    ap.add_argument("--audit-skin", default="", help="只对指定皮肤运行实时视觉审计")
    ap.add_argument("--audit-theme", default="", help="只对指定明暗运行实时视觉审计")
    ap.add_argument("--audit-only", default="", help="传给 ui_audit.py 的 --only 页面")
    args = ap.parse_args()

    env = ascii_env()
    print(f"workspace = {ROOT}")
    print(f"CARGO_TARGET_DIR = {env.get('CARGO_TARGET_DIR', '(default)')}")

    if args.audit_skin:
        server_exe = build_server(env, release=args.release) if args.build_server else resolve_live_server()
        run_live_suite(server_exe, env, args.audit_skin, args.audit_theme, args.audit_only)
        return 0

    run_step("皮肤登记表检查", [sys.executable, "-B", str(TOOLS_SKIN / "skin_registry.py"), "--check"], env=env)
    run_step("CSS 契约与皮肤钩子严格检查", [sys.executable, "-B", str(TOOLS_SKIN / "skin_lint.py"), "--strict", "--warn-as-error"], env=env)
    run_step("语义契约门禁（内核真值↔前端消费点）", [sys.executable, "-B", str(ROOT / "tools" / "contract_review.py")], env=env)
    run_step("发布目录定位回归 (test_release_paths.py)", [sys.executable, "-B", str(ROOT / "tools" / "test_release_paths.py")], env=env)
    run_step("演出模板兼容回归", ["node", str(ROOT / "tools" / "test_scene_roundtrip.mjs")], env=env)
    run_step("演出翻转轨道回归", ["node", str(ROOT / "tools" / "test_scene_flip.mjs")], env=env)
    run_step("舞台坐标稳定性回归", ["node", str(ROOT / "tools" / "test_coordinate_contract.mjs")], env=env)
    run_step("Rust 共享规则与富文本回归", ["node", str(ROOT / "tools" / "test_kernel_rules.mjs")], env=env)
    run_step("前端纯领域模块回归", ["node", str(ROOT / "tests" / "frontend" / "test_frontend_domain.mjs")], env=env)
    print("\n==> 前端 JS 语法检查")
    check_js_syntax()

    if not args.no_clippy:
        run_step(
            "Rust Workspace Clippy (-D warnings)",
            ["cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings"],
            env=env,
        )

    if not args.no_tests:
        run_step(
            "Rust 内核与服务端单元测试",
            ["cargo", "test", "--workspace", "--lib", "--", "--test-threads=4"],
            env=env,
        )

    server_exe = None
    if args.build_server:
        server_exe = build_server(env, release=args.release)

    if args.live:
        if server_exe is None:
            server_exe = resolve_live_server()
        print(f"live server = {server_exe}")
        run_live_suite(server_exe, env)
        if os.name == "nt":
            coordinate_env = dict(env, MW_TEST_SERVER=str(server_exe), MW_TEST_FRONTEND=str(ROOT / "frontend"))
            run_step("舞台坐标与边界真实浏览器回归", [sys.executable, "-B", str(ROOT / "tools" / "test_stage_coordinates.py")], env=coordinate_env)

    print("\n[OK] 全部检查通过。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
