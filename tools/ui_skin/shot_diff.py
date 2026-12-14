#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 截图像素比对（依赖 Pillow）

用途：改样式前后各拍一组截图，逐像素比一比，看看有没有「本来不该变却变了」的地方。
改皮肤前先跑一遍，心里有底。

用法：
  python tools/ui_skin/shot_diff.py --a .ui-skin-build/shots-before --b .ui-skin-build/shots-after
  python tools/ui_skin/shot_diff.py --a 旧目录 --b 新目录 --out 差异图目录 --top 6

退出码：0 = 全部一致（差异率都低于阈值）；1 = 有差异。
"""
import argparse
import os
import sys

try:
    from PIL import Image, ImageChops
except ImportError:
    raise SystemExit("没装 Pillow：py -3 -m install pillow")


def compare(pa, pb, tol, out_png=None):
    a = Image.open(pa).convert("RGB")
    b = Image.open(pb).convert("RGB")
    if a.size != b.size:
        return None, a.size, b.size
    d = ImageChops.difference(a, b)
    # 任一通道差超过 tol 就算「变了」
    mask = d.convert("L").point(lambda v: 255 if v > tol else 0)
    for ch in ("R", "G", "B"):
        m2 = d.getchannel(ch).point(lambda v: 255 if v > tol else 0)
        mask = ImageChops.lighter(mask, m2)
    bbox = mask.getbbox()
    changed = sum(mask.histogram()[255:])
    total = a.size[0] * a.size[1]
    if out_png and changed:
        vis = a.copy()
        vis.paste((255, 0, 90), mask=mask)
        vis.save(out_png)
    return changed / float(total), a.size, bbox


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--a", required=True, help="基准截图目录")
    ap.add_argument("--b", required=True, help="待比目录")
    ap.add_argument("--tol", type=int, default=8, help="单通道容差，默认 8")
    ap.add_argument("--thresh", type=float, default=0.002, help="单张允许的差异比例，默认 0.002（千分之二）")
    ap.add_argument("--out", default="", help="把有差异的图标红后存到这个目录")
    ap.add_argument("--top", type=int, default=6, help="只列差异最大的几张")
    args = ap.parse_args()
    if args.out:
        os.makedirs(args.out, exist_ok=True)

    names = sorted(n for n in os.listdir(args.a) if n.lower().endswith(".png") and os.path.isfile(os.path.join(args.b, n)))
    if not names:
        raise SystemExit("两个目录里没有同名的 .png，检查路径")
    rows, bad = [], 0
    for n in names:
        out_png = os.path.join(args.out, n) if args.out else None
        r, size, extra = compare(os.path.join(args.a, n), os.path.join(args.b, n), args.tol, out_png)
        if r is None:
            rows.append((9.99, n, "尺寸不同：%s vs %s" % (size, extra)))
            bad += 1
            continue
        rows.append((r, n, "" if not extra else "范围 %s" % (extra,)))
        if r > args.thresh:
            bad += 1
    rows.sort(reverse=True)
    for r, n, note in rows[:args.top]:
        print("%7.3f%%  %-24s %s" % (r * 100, n, note))
    print("共 %d 张，超过阈值 %d 张，最大差异 %.3f%%" % (len(rows), bad, rows[0][0] * 100))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
