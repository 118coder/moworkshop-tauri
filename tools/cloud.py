#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""摸工坊 · 云端流程轻量触发脚本（只在本地发请求，不编译、不截图、不落缓存）。

用法：
  python tools/cloud.py status
  python tools/cloud.py shots                                   # 导出前端设计图（默认 3 皮肤 × 明暗 × 8 视图）
  python tools/cloud.py shots --skins echo --themes light --scale 1920x1080
  python tools/cloud.py shots --full --scenes                   # 附加全 UI 截图 + 交互场景截图
  python tools/cloud.py build                                   # 触发 Tauri 安装包云端构建
  python tools/cloud.py watch <run_id>
  python tools/cloud.py download <run_id> <输出目录> [--name 关键字]

令牌来源：环境变量 GITHUB_TOKEN / GH_TOKEN，或本仓库 origin 地址里自带的凭据。
"""
import argparse
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API = "https://api.github.com"


def _remote():
    url = subprocess.check_output(["git", "remote", "get-url", "origin"], cwd=ROOT, text=True).strip()
    m = re.search(r"github\.com[:/]([^/]+)/([^/.]+?)(?:\.git)?$", url)
    if not m:
        raise SystemExit("无法从 origin 解析 GitHub 仓库：" + url)
    token = None
    tm = re.match(r"https://[^:]+:([^@]+)@", url)
    if tm:
        token = tm.group(1)
    return m.group(1) + "/" + m.group(2), token


def _request(method, path, token, body=None, accept="application/vnd.github+json", raw=False):
    headers = {"Authorization": "Bearer " + (token or ""), "Accept": accept, "User-Agent": "moworkshop-cloud"}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(API + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            content = r.read()
            return content if raw else (json.loads(content.decode("utf-8")) if content else None)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "ignore")[:400]
        raise SystemExit(f"GitHub API {e.code} {path}: {detail}")


def cmd_status(slug, token, args):
    runs = _request("GET", f"/repos/{slug}/actions/runs?per_page=8", token)["workflow_runs"]
    for r in runs:
        print(f"{r['id']}  {r['name'][:26]:26}  {r['head_sha'][:7]}  {r['status']:10}  {r['conclusion'] or '-'}")
    if runs:
        print(f"\n页面：{runs[0]['html_url'].rsplit('/', 1)[0]}")


def _latest_run(slug, token, workflow, branch):
    data = _request("GET", f"/repos/{slug}/actions/workflows/{workflow}/runs?branch={branch}&per_page=5", token)
    return data["workflow_runs"][0] if data["workflow_runs"] else None


def cmd_dispatch(slug, token, workflow, inputs, args):
    ref = args.ref
    try:
        _request("POST", f"/repos/{slug}/actions/workflows/{workflow}/dispatches", token, {"ref": ref, "inputs": inputs})
    except SystemExit as e:
        if "422" in str(e):
            raise SystemExit("触发被拒绝：请确认工作流已推到远端且分支/输入合法。\n" + str(e))
        raise
    run = None
    for _ in range(10):
        time.sleep(1.5)
        run = _latest_run(slug, token, workflow, ref)
        if run and run["status"] in ("queued", "in_progress", "completed"):
            break
    print("已触发：" + (run["html_url"] if run else "(未查询到运行，请到 Actions 页面查看)"))
    if run and args.watch:
        cmd_watch(slug, token, type("A", (), {"run_id": str(run["id"])})())


def cmd_watch(slug, token, args):
    rid = str(args.run_id)
    while True:
        r = _request("GET", f"/repos/{slug}/actions/runs/{rid}", token)
        print(f"{time.strftime('%H:%M:%S')}  {r['status']}  {r['conclusion'] or '-'}")
        if r["status"] == "completed":
            print("结果：" + r["conclusion"] + "  " + r["html_url"])
            return 0 if r["conclusion"] == "success" else 1
        time.sleep(15)


def cmd_download(slug, token, args):
    rid = str(args.run_id)
    arts = _request("GET", f"/repos/{slug}/actions/runs/{rid}/artifacts", token)["artifacts"]
    if args.name:
        arts = [a for a in arts if args.name.lower() in a["name"].lower()]
    if not arts:
        raise SystemExit("该次运行没有匹配的 Artifact。")
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    for a in arts:
        # GitHub 返回 302 到带 SAS 的对象存储地址；对象存储不能带 Authorization 头。
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None
        opener = urllib.request.build_opener(NoRedirect)
        req = urllib.request.Request(
            f"{API}/repos/{slug}/actions/artifacts/{a['id']}/zip",
            headers={"Authorization": "Bearer " + token, "User-Agent": "moworkshop-cloud"},
        )
        try:
            resp = opener.open(req, timeout=60)
            data = resp.read()
        except urllib.error.HTTPError as e:
            loc = e.headers.get("Location")
            if not loc:
                raise SystemExit(f"下载失败 HTTP {e.code}")
            with urllib.request.urlopen(loc, timeout=180) as r:
                data = r.read()
        target = out / a["name"]
        target.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            z.extractall(target)
        print(f"已下载并解压：{target}（{a['size_in_bytes'] / 1048576:.1f} MB）")


def main():
    ap = argparse.ArgumentParser(description="摸工坊云端流程轻量触发脚本（本地只发 API 请求）")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status", help="查看最近 8 次云端运行")
    b = sub.add_parser("build", help="触发 Tauri 安装包云端构建")
    b.add_argument("--ref", default="tauri2")
    b.add_argument("--watch", action="store_true")
    s = sub.add_parser("shots", help="触发云端前端设计图导出")
    s.add_argument("--skins", default="echo,macos,studio", help="皮肤 id，逗号分隔")
    s.add_argument("--themes", default="light,dark", help="明暗，逗号分隔")
    s.add_argument("--views", default="", help="图册视图，逗号分隔；留空=全部")
    s.add_argument("--scale", default="1600x900")
    s.add_argument("--full", action="store_true", help="附加全 UI 截图（约 31 张 × 皮肤 × 明暗）")
    s.add_argument("--scenes", action="store_true", help="附加交互场景截图")
    s.add_argument("--ref", default="tauri2")
    s.add_argument("--watch", action="store_true")
    w = sub.add_parser("watch", help="等待某次运行结束")
    w.add_argument("run_id")
    d = sub.add_parser("download", help="下载某次运行的 Artifacts 到本地（可选，按需才占盘）")
    d.add_argument("run_id")
    d.add_argument("out")
    d.add_argument("--name", default="")
    args = ap.parse_args()

    slug, remote_token = _remote()
    token = None
    for k in ("GITHUB_TOKEN", "GH_TOKEN", "GITHUB_API_TOKEN"):
        token = os.environ.get(k) or token
    token = token or remote_token
    if not token:
        raise SystemExit("缺少 GitHub 令牌：设置 GITHUB_TOKEN 环境变量，或在 git origin 地址里带凭据。")

    if args.cmd == "status":
        cmd_status(slug, token, args)
    elif args.cmd == "build":
        cmd_dispatch(slug, token, "build-tauri.yml", {}, args)
    elif args.cmd == "shots":
        inputs = {
            "skins": args.skins,
            "themes": args.themes,
            "views": args.views,
            "scale": args.scale,
            "full_shots": "true" if args.full else "false",
            "scenes": "true" if args.scenes else "false",
        }
        cmd_dispatch(slug, token, "cloud-ui-shots.yml", inputs, args)
    elif args.cmd == "watch":
        sys.exit(cmd_watch(slug, token, args))
    elif args.cmd == "download":
        cmd_download(slug, token, args)


if __name__ == "__main__":
    main()
