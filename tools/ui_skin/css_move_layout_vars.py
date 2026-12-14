#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一次性迁移（留档，2026-12-12）：把旧视觉层里「只声明自定义属性」的规则删掉。

背景：css_split.py 拆层时把所有自定义属性都归到了视觉层，但其中一部分其实是布局预算
（专业模式中间区五段高度、轨道高、窄窗口面板宽）。这些已经手写进结构层
frontend/css/core/layout/budget.css（改成读 token），所以这里把旧层里的原件删掉，
免得同一个变量在两层里各说各的。

用法：
  py -3 tools/ui_skin/css_move_layout_vars.py --css-dir frontend/css/_legacy [--dry-run]
"""
import argparse
import glob
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cssparse


def is_custom_only(rule):
    return isinstance(rule, cssparse.Rule) and bool(rule.decls) and all(d.prop.startswith("--") for d in rule.decls)


def prune(node, removed, path):
    """递归删掉只含自定义属性的规则；空的 @media 也一并删。返回 (是否保留本节点)。"""
    if is_custom_only(node):
        removed.append("%s  %s  {%s}" % (path, " ".join(node.prelude.split()),
                                         "; ".join("%s: %s" % (d.prop, " ".join(d.value.split())) for d in node.decls)))
        return False
    if isinstance(node, cssparse.AtBlock) and node.children is not None:
        kept = []
        for child in node.children:
            if prune(child, removed, path + " @%s %s" % (node.name, " ".join((node.prelude or "").split()))):
                kept.append(child)
        node.children = kept
        if not kept and not node.decls:
            return False
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--css-dir", required=True)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    for path in sorted(glob.glob(os.path.join(args.css_dir, "*.css"))):
        text = open(path, encoding="utf-8").read()
        nodes = cssparse.parse(text)
        removed = []
        kept = [n for n in nodes if prune(n, removed, os.path.basename(path))]
        if not removed:
            continue
        for line in removed:
            print("删除  " + line)
        if not args.dry_run:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(cssparse.to_text(kept))
            print("已改写 %s" % path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
