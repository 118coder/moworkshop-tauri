#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 GitHub Actions 最新 parity run 的 artifact 读回 fuzz 结果，合并进仓库台账。

由每日 automation 调用（本地跑，token 从用户 memory 读）。CI runner 上写的台账
不会回仓库，所以必须用这个脚本把每天的 fuzz 结果真正落库，才能累计连续 7 天。

用法：
  merge_fuzz_ledger.py --token <ghp_xxx>
  merge_fuzz_ledger.py --token-file <路径>   # 从文件首行读 token
"""
import argparse
import datetime
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
LEDGER = PARITY / "fuzz_ledger.json"
REPO = "118coder/moworkshop-tauri"
WORKFLOW = "parity.yml"
API = "https://api.github.com"


def api_get(path, token):
    req = urllib.request.Request(API + path, headers={
        "Authorization": "token " + token,
        "Accept": "application/vnd.github+json",
        "User-Agent": "moworkshop-parity-ledger",
    })
    return json.loads(urllib.request.urlopen(req, timeout=30).read())


def consecutive_ok_streak(days):
    from datetime import date
    ds = sorted({date.fromisoformat(d) for d in days})
    if not ds:
        return []
    streak = [ds[-1]]
    for d in reversed(ds[:-1]):
        if (streak[-1] - d).days == 1:
            streak.append(d)
        else:
            break
    return [d.isoformat() for d in reversed(streak)]


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--token")
    g.add_argument("--token-file")
    args = ap.parse_args()
    token = args.token
    if args.token_file:
        token = Path(args.token_file).read_text(encoding="utf-8").strip().splitlines()[0].strip()
        token = token.split()[-1]  # 容忍 "GITHUB令牌：ghp_xxx" 这种行

    # 找最近一次成功的 parity run
    runs = api_get(f"/repos/{REPO}/actions/workflows/{WORKFLOW}/runs?per_page=20", token)
    run = next((r for r in runs.get("workflow_runs", [])
                if r.get("conclusion") == "success"), None)
    if not run:
        print("没有成功的 parity run，无法合并台账")
        return 1

    # 找它的 artifact（MoWorkshop-Parity-*）
    arts = api_get(f"/repos/{REPO}/actions/runs/{run['id']}/artifacts?per_page=20", token)
    art = next((a for a in arts.get("artifacts", [])
                if a["name"].startswith("MoWorkshop-Parity-")), None)
    if not art:
        print("该 run 没有 parity artifact")
        return 1

    # 下载 artifact zip：GitHub 会 302 到 CDN，CDN 拒绝带 Authorization 的请求，
    # 因此手动跟随重定向且不转发 token。
    class NoAuthRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return urllib.request.Request(newurl, headers={"User-Agent": "moworkshop-parity-ledger"})

    opener = urllib.request.build_opener(NoAuthRedirect)
    req = urllib.request.Request(f"{API}/repos/{REPO}/actions/artifacts/{art['id']}/zip",
                                 headers={"User-Agent": "moworkshop-parity-ledger",
                                          "Authorization": "token " + token})
    raw = opener.open(req, timeout=60).read()
    fuzz = None
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        for n in zf.namelist():
            if n.endswith("fuzz_failures.json"):
                fuzz = json.loads(zf.read(n).decode("utf-8"))
                break
    if not fuzz:
        print("artifact 里没有 fuzz_failures.json")
        return 1

    date = fuzz.get("date")
    if not date:
        print("fuzz_failures.json 缺 date 字段（需更新后重跑 CI）")
        return 1

    ledger = {"runs": []}
    if LEDGER.is_file():
        try:
            ledger = json.loads(LEDGER.read_text(encoding="utf-8"))
        except Exception:
            pass
    runs_list = [r for r in ledger.get("runs", []) if r.get("date") != date]
    runs_list.append({"date": date, "seed": fuzz.get("seed"),
                      "n": fuzz.get("n"), "ran": fuzz.get("ran"),
                      "failures": len(fuzz.get("failures", [])),
                      "ok": not fuzz.get("failures")})
    runs_list.sort(key=lambda r: r["date"])
    ok_days = sorted({r["date"] for r in runs_list if r["ok"]})
    LEDGER.write_text(json.dumps({
        "runs": runs_list,
        "consecutive_ok_days": len(consecutive_ok_streak(ok_days)),
        "ok_days": ok_days,
        "note": "每天至少一次 fuzz 全绿即记一天；连续 7 天满足验收第 4 条。",
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"合并台账：{date} ok={not fuzz.get('failures')} "
          f"连续全绿 {len(consecutive_ok_streak(ok_days))} 天")
    return 0 if not fuzz.get("failures") else 1


if __name__ == "__main__":
    raise SystemExit(main())
