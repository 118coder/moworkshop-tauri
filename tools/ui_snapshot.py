#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 无头截图工具（Windows / Edge headless）

用途：改 UI 时批量导出「全界面 / 全弹窗 / 全按钮」截图，做视觉回归对比。
依赖：本机 Microsoft Edge（Windows 自带）。

用法：
  python tools/ui_snapshot.py
  python tools/ui_snapshot.py --base http://127.0.0.1:8799 --out E:\\moworkshop-build\\shots\\ui
  python tools/ui_snapshot.py --only normal,pro,buttons
  python tools/ui_snapshot.py --scale 1600x900
"""
import argparse
import os
import subprocess
import sys
import time
from urllib.parse import quote

EDGE_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]

# (文件名, URL 查询串, 说明)
SHOTS = [
    ("01-simple", "?mode=simple&shot=simple", "简易模式"),
    ("02-normal", "?shot=normal&media=Background&sel=%E5%88%97%E8%BD%A6%E7%96%BE%E9%A9%B0", "普通模式·背景页签"),
    ("03-normal-empty", "?shot=normal", "普通模式（默认）"),
    ("03a-normal-pos", "?shot=normal&media=Pos", "普通模式·位置页签"),
    ("03b-normal-text", "?shot=normal&media=Text", "普通模式·字体页签"),
    ("03c-normal-bubble", "?shot=normal&media=Bubble", "普通模式·气泡页签"),
    ("03d-normal-anim", "?shot=normal&media=Animation&sel=%E5%8F%B2%E8%80%90%E5%B0%94_%E5%BC%80%E5%BF%83", "普通模式·立绘页签"),
    ("03e-normal-audio", "?shot=normal&media=Audio", "普通模式·音频页签"),
    ("03f-normal-char", "?shot=normal&char=%E7%AC%A6%E8%AF%86", "普通模式·角色页签"),
    ("03g-normal-script", "?shot=normal&tab=script&line=120", "普通模式·剧本页签"),
    ("03h-normal-tabmenu", "?shot=normal&tab=script&rglmenu=command", "普通模式·Tab联想菜单(行类型)"),
    ("03i-normal-tabset", "?shot=normal&tab=script&rglmenu=set", "普通模式·Tab联想菜单(设置参数)"),
    ("03h-normal-epseq", "?shot=normal&epseq=%E7%AC%AC%E4%B8%80%E9%9B%86%2C%E7%AC%AC%E4%B8%89%E9%9B%86", "普通模式·多剧本页签"),
    ("04-pro", "?shot=pro&mode=pro", "专业模式（全轨道）"),
    ("04a-pro-script", "?mode=pro&shot=pro&dock=script", "专业模式·剧本坞焦点"),
    ("04b-pro-focus-stage", "?mode=pro&shot=pro&focus=1", "专业模式·舞台专注"),
    ("04c-avg", "?shot=avg&mode=avg", "AVG 模式·Block 编辑"),
    ("04d-avg-debug", "?shot=avg&mode=avg&avgview=debug", "AVG 模式·调试运行"),
    ("04e-avg-basic", "?shot=avg&mode=avg&avglayout=basic", "AVG 模式·基础布局"),
    ("04f-avg-blocks", "?shot=avg&mode=avg&avgmenu=1", "AVG 模式·Block插入菜单(官方7类)"),
    ("04g-avg-cue", "?shot=avg&mode=avg&avgtlview=cue", "AVG 演出·提词本视图"),
    ("04h-avg-script", "?shot=avg&mode=avg&avgtlview=script", "AVG 演出·台本轨道视图"),
    ("05-export", "?shot=export", "导出弹窗"),
    ("06-import", "?shot=import", "导入弹窗"),
    ("07-settings", "?shot=settings", "设置·通用"),
    ("08-settings-ai", "?shot=ai-settings", "设置·AI 接口"),
    ("09-ai", "?shot=ai", "AI 助手"),
    ("10-mcp", "?shot=mcp", "MCP 面板"),
    ("11-problems", "?shot=problems", "问题清单"),
    ("12-rgpj", "?shot=rgpj", "回声工程面板"),
    ("13-project", "?shot=project", "工程管理"),
    ("14-buttons", "?shot=buttons", "控件目录（全按钮）"),
]


def find_edge():
    for p in EDGE_CANDIDATES:
        if os.path.isfile(p):
            return p
    raise SystemExit("找不到 Microsoft Edge，请确认已安装（Windows 10/11 自带）。")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8799", help="本地服务地址")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "shots", "ui"))
    ap.add_argument("--only", default="", help="只截指定项，逗号分隔，如 normal,pro")
    ap.add_argument("--scale", default="1600x900", help="窗口尺寸，默认 1600x900（16:9）")
    ap.add_argument("--profile-root", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".ui-snap-profile"))
    ap.add_argument("--theme", default="", help="指定明暗：light / dark（不填 = 跟随系统），文件名加后缀")
    ap.add_argument("--skin", default="", help="指定皮肤 id（frontend/skins/ 下的文件夹名），文件名加后缀")
    ap.add_argument("--motion", action="store_true", help="不冻结过渡和动画（平时看效果用；比对基准不要加）")
    ap.add_argument("--extra", default="", help="额外网址参数，原样接在最后，如 epseq=第一集")
    args = ap.parse_args()

    edge = find_edge()
    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)
    w, h = args.scale.lower().split("x")

    wanted = [s.strip() for s in args.only.split(",") if s.strip()]
    items = [s for s in SHOTS if not wanted or any(k in s[0] for k in wanted)]

    extra = []
    if not args.motion:
        extra.append("freeze=1")  # 关掉页面里的过渡和动画，截图才能逐像素复现（比对用）
    if args.skin:
        extra.append("skin=" + quote(args.skin))
    if args.theme:
        extra.append("theme=" + quote(args.theme))
    if args.extra:
        extra.append(args.extra)
    suffix = ("-" + args.skin if args.skin else "") + ("-" + args.theme if args.theme else "")

    print(f"Edge   : {edge}")
    print(f"Base   : {args.base}")
    print(f"Output : {out_dir}")
    if extra:
        print(f"参数   : {'&'.join(extra)}")
    print(f"共 {len(items)} 张\n")

    ok = 0
    for name, query, desc in items:
        png = os.path.join(out_dir, f"{name}{suffix}.png")
        profile = os.path.abspath(os.path.join(args.profile_root, name + suffix))
        cmd = [
            edge,
            "--headless=new", "--disable-gpu", "--hide-scrollbars",
            "--no-first-run", "--no-default-browser-check",
            f"--window-size={w},{h}",
            f"--user-data-dir={profile}",
            f"--virtual-time-budget=8000",
            f"--screenshot={png}",
            "{}/{}{}{}".format(args.base, query, "&" if "?" in query else "?", "&".join(extra)),
        ]
        t0 = time.time()
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        size = os.path.getsize(png) if os.path.isfile(png) else 0
        status = "OK " if size > 5000 else "FAIL"
        if size > 5000:
            ok += 1
        print(f"[{status}] {name:<16} {desc:<12} {size/1024:7.1f} KB  {time.time()-t0:4.1f}s")

    print(f"\n完成 {ok}/{len(items)} 张，目录：{out_dir}")
    return 0 if ok == len(items) else 1


if __name__ == "__main__":
    sys.exit(main())
