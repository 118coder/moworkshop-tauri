#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 交互场景拍照

给「需要先操作一下才看得到」的界面拍截图：滑翔提示气泡、Toast、命令面板、右键菜单、
播放键变形、滑块数值气泡、空状态插画……检查皮肤的动效和浮层在亮 / 暗下的样子时用。

引擎是同目录的 ui_live.mjs（调试协议驱动 Edge，按真实时间等动画走完再截），
比 ui_snapshot.py 的「虚拟时钟」更接近真实浏览器——带动画的页面用它，不会截到动效走一半的样子。

依赖：本机 Microsoft Edge、Node 22 以上；先启动本地服务。
用法：
  python tools/ui_skin/ui_scene.py --base http://127.0.0.1:8787                       # 全部内置场景，亮色
  python tools/ui_skin/ui_scene.py --base http://127.0.0.1:8787 --theme dark          # 暗色
  python tools/ui_skin/ui_scene.py --base http://127.0.0.1:8787 --skin pop             # 指定皮肤
  python tools/ui_skin/ui_scene.py --base http://127.0.0.1:8787 --only tip,toast      # 只拍几个场景
  python tools/ui_skin/ui_scene.py --base http://127.0.0.1:8787 --only 04-pro --js "MW.toast('你好', 'ok', 60000)"
输出：--out 指定的目录（默认 <项目>/.ui-scene-shots，看完记得删），文件名 <场景>-<皮肤>-<明暗>.png
"""
import argparse
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
LIVE = os.path.join(HERE, "ui_live.mjs")
ROOT = os.path.dirname(os.path.dirname(HERE))

# 场景名 -> (用哪一张界面当底板（tools/ui_snapshot.py 的 SHOTS 表里的查询串）, 页面画完后执行的 JS)
SCENES = [
    ("tip", "?shot=pro&mode=pro", """
      (() => {
        const els = Array.from(document.querySelectorAll('#app [data-tip]'));
        const b = els.find((e) => e.getBoundingClientRect().width > 12) || els[0];
        if (!b) return;
        const r = b.getBoundingClientRect();
        b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + 6 }));
      })()"""),
    ("toast", "?shot=pro&mode=pro", """
      (() => {
        MW.toast('已保存', 'ok', 60000);
        setTimeout(() => MW.toast('有 1 处需要留意', 'warn', 60000), 500);
        setTimeout(() => MW.toast('导出失败：磁盘空间不足', 'err', 60000), 1000);
      })()"""),
    ("cmdk", "?shot=pro&mode=pro", "MW.Dialogs.openCmdk();"),
    ("ctx", "?shot=pro&mode=pro", """
      MW.showContext(420, 330, [
        { label: '在下方插入台词', icon: 'bubble', kbd: 'Enter' },
        { label: '插入背景切换', icon: 'image' },
        { label: '给这行加效果', icon: 'wand' },
        { sep: true },
        { label: '复制这行', icon: 'copy', kbd: 'Ctrl D' },
        { label: '上移', icon: 'arrow-up' },
        { sep: true },
        { label: '删除这行', icon: 'trash', danger: true },
      ]);"""),
    ("play", "?shot=pro&mode=pro", "document.querySelector('#playBtn').click();"),
    ("slider", "?shot=pro&mode=pro", """
      (() => {
        const r = document.querySelector('#volSlider');
        if (!r) return;
        r.classList.add('is-drag');
        const b = r.parentElement && r.parentElement.querySelector('.ux-slider-bub');
        if (b) b.classList.add('is-drag');
      })()"""),
    ("switch", "?shot=settings", "document.querySelectorAll('.modal .toggle').forEach((t) => t.classList.toggle('on'));"),
    ("empty", "?shot=avg&mode=avg", """
      (() => {
        const host = document.querySelector('#avgBlocks .avg-block-list');
        if (!host) return;
        host.innerHTML = '<div class="empty" style="padding:40px 20px"><strong>这个 Fragment 还没有内容</strong>从上面的「插入」加一个 Block 开始</div>';
      })()"""),
]

ap = argparse.ArgumentParser()
ap.add_argument("--base", default="http://127.0.0.1:8787")
ap.add_argument("--out", default=os.path.join(ROOT, ".ui-scene-shots"))
ap.add_argument("--only", default="", help="只拍指定场景，逗号分隔")
ap.add_argument("--skin", default="")
ap.add_argument("--theme", default="", help="light / dark")
ap.add_argument("--js", default="", help="自己写的一段 JS（代替内置场景），配合 --only <查询串>")
ap.add_argument("--wait", default="2500", help="执行 JS 之后等多久再截（毫秒）")
args = ap.parse_args()

wanted = [s.strip() for s in args.only.split(",") if s.strip()]


def run(name, query, js):
    suffix = ("-" + args.skin if args.skin else "") + ("-" + args.theme if args.theme else "")
    out_dir = os.path.join(os.path.abspath(args.out), name)
    os.makedirs(out_dir, exist_ok=True)
    png = os.path.join(out_dir, name + suffix + ".png")
    cmd = ["node", LIVE, "--base", args.base, "--url", query, "--js", js.strip(), "--out", png, "--wait", args.wait]
    if args.skin:
        cmd += ["--skin", args.skin]
    if args.theme:
        cmd += ["--theme", args.theme]
    print("== %s" % name)
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
    lines = [l for l in (r.stdout + r.stderr).splitlines() if l.strip()]
    print("   " + ("\n   ".join(lines[-3:]) if lines else "(没有输出)"))
    return r.returncode


def main():
    bad = 0
    if args.js:
        if not wanted:
            raise SystemExit("--js 要配合 --only <界面查询串>，例如 --only \"?shot=pro&mode=pro\"")
        bad += run("custom", wanted[0], args.js)
    else:
        for name, query, js in SCENES:
            if wanted and name not in wanted:
                continue
            bad += run(name, query, js)
    print("\n截图目录：%s" % os.path.abspath(args.out))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
