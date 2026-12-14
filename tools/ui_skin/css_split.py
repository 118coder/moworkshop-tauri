#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 旧 CSS 拆层工具（一次性迁移用，留档备查）

把每个旧样式文件机械地拆成两份，每条声明只进其中一份：
  结构层（structure）：只管「在哪、多大、怎么排」——位置、尺寸、弹性/网格、层级、溢出
  旧视觉层（legacy）  ：其余全部——颜色、边框、阴影、字体、动效

用法：
  python tools/ui_skin/css_split.py --css-dir frontend/css --out-report .ui-skin-build/split_report.json

输出（都写在 --css-dir 下）：
  core/layout/<原名>   @layer structure { ... }
  _legacy/<原名>       @layer legacy { ... }
  core/_legacy-tokens.css  旧的 :root 变量块，原样搬过去（后面换契约 token 时再清）

为什么能保证不坏：同一个属性只会落进同一层，两层各管各的属性，
叠加起来的最终效果和拆之前一致；层内先后顺序也照旧。
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cssparse as C

# 原来的引入顺序（index.html 里的顺序），不能乱
ORDER = ["base", "shell", "stage", "timeline", "panels", "dialogs",
         "echo-ui", "echo-normal", "ui-buttons", "skin-normal", "avg-studio", "rgl-editor"]

STRUCT_EXACT = set("""
box-sizing display position top right bottom left z-index float clear
width height min-width min-height max-width max-height
inline-size block-size min-inline-size min-block-size max-inline-size max-block-size
overflow overflow-x overflow-y overflow-inline overflow-block resize
gap row-gap column-gap order align-self align-items align-content align-tracks
justify-self justify-items justify-content justify-tracks place-items place-content place-self
margin padding visibility pointer-events cursor contain content-visibility
table-layout border-collapse border-spacing empty-cells caption-side
white-space word-break overflow-wrap word-wrap text-overflow text-align text-indent
vertical-align object-fit object-position aspect-ratio
transform transform-origin transform-style transform-box translate rotate scale perspective
perspective-origin backface-visibility will-change touch-action isolation clip zoom
scroll-behavior scrollbar-gutter overscroll-behavior overscroll-behavior-x overscroll-behavior-y
writing-mode user-select -webkit-user-select -webkit-user-drag -webkit-box-orient
-webkit-box-direction container-type container-name text-align-last line-break
""".split())

STRUCT_PREFIX = ("flex", "grid", "margin-", "padding-", "inset", "row-gap", "column-gap",
                 "top-", "-top", "-right", "-bottom", "-left", "scroll-margin", "scroll-padding",
                 "-webkit-line-clamp", "translate-", "rotate-", "scale-")

# 这些名字按整体匹配（避免被前缀规则误伤）
NEVER_PREFIX = ("text-", "border-")


def classify(prop, value):
    """返回 'S'（结构）或 'V'（视觉）。"""
    v = value.strip()
    if prop.startswith("--"):
        return "V"
    # content / opacity 一律算视觉：它们常被「状态规则」改写（如 .open 时 opacity:1），
    # 基础值和状态值必须留在同一层，否则层间不比权重，会把状态压掉。
    if prop in STRUCT_EXACT:
        return "S"
    if prop.startswith(NEVER_PREFIX):
        if prop in ("text-overflow", "text-align", "text-indent"):
            return "S"
        return "V"
    if prop.startswith(STRUCT_PREFIX):
        return "S"
    return "V"


KNOWN_VISUAL = set("""
color background background-color background-image background-size background-position
background-repeat background-clip background-attachment background-origin background-blend-mode
border border-width border-style border-color border-top border-right border-bottom border-left
border-radius border-top-left-radius border-top-right-radius border-bottom-left-radius
border-bottom-right-radius border-image border-top-width border-bottom-width border-left-width
border-right-width border-top-style border-bottom-style border-left-style border-right-style
border-top-color border-bottom-color border-left-color border-right-color
outline outline-width outline-style outline-color outline-offset box-shadow text-shadow
opacity filter backdrop-filter mix-blend-mode
font font-family font-size font-weight font-style font-variant font-stretch font-feature-settings
font-kerning font-variant-ligatures font-variant-numeric font-variant-caps font-optical-sizing line-height letter-spacing word-spacing
text-decoration text-decoration-line text-decoration-color text-decoration-style text-decoration-thickness
text-underline-offset text-transform text-rendering text-shadow text-fill-color text-stroke
transition transition-property transition-duration transition-timing-function transition-delay
animation animation-name animation-duration animation-timing-function animation-delay
animation-iteration-count animation-direction animation-fill-mode animation-play-state
content quotes counter-reset counter-increment list-style-type list-style-position list-style-image
appearance -webkit-appearance accent-color caret-color fill stroke fill-opacity stroke-width color-scheme clip-path
mask mask-image mask-mode mask-repeat mask-position mask-clip mask-origin mask-size mask-composite
-webkit-mask -webkit-mask-image -webkit-mask-size -webkit-mask-repeat -webkit-mask-position
-webkit-background-clip -webkit-text-fill-color -webkit-text-stroke -webkit-text-stroke-width
-webkit-font-smoothing -moz-osx-font-smoothing -o-font-smoothing -ms-overflow-style scrollbar-width
scrollbar-color image-rendering shape-rendering vector-effect src unicode-range font-display
size box-decoration-break hyphens tab-size
""".split())


def split_decls(decls, unknown):
    s, v = [], []
    for d in decls:
        if classify(d.prop, d.value) == "S":
            s.append(d)
        else:
            v.append(d)
            if d.prop not in KNOWN_VISUAL and not d.prop.startswith("--"):
                unknown.add(d.prop)
    return s, v


def split_nodes(nodes, kind, unknown):
    """按种类（'S' 或 'V'）挑出节点，返回新节点列表（可能为空）。"""
    out = []
    for nd in nodes:
        if isinstance(nd, C.Rule):
            s, v = split_decls(nd.decls, unknown)
            keep = s if kind == "S" else v
            if keep:
                r = C.Rule(nd.prelude, keep, nd.lead if kind == "S" else [])
                out.append(r)
        elif isinstance(nd, C.AtStmt):
            raise ValueError("源文件里有 %s，请先手工处理" % nd.raw)
        elif isinstance(nd, C.AtBlock):
            if nd.name in ("keyframes", "font-face", "page", "property"):
                if kind == "V":
                    out.append(nd)
                continue
            kids = split_nodes(nd.children, kind, unknown)
            s, v = split_decls(nd.decls, unknown)
            keep = s if kind == "S" else v
            if kids or keep:
                blk = C.AtBlock(nd.name, nd.prelude)
                blk.children = kids
                blk.decls = keep
                out.append(blk)
    return out


def pull_root_tokens(nodes):
    """把 :root{全是变量} 的规则抽出来，单独成文件。"""
    roots, rest = [], []
    for nd in nodes:
        if isinstance(nd, C.Rule) and nd.prelude == ":root" and any(d.prop.startswith("--") for d in nd.decls):
            roots.append(nd)
        else:
            rest.append(nd)
    return roots, rest


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--css-dir", default=os.path.join("frontend", "css"))
    ap.add_argument("--out-dir", default="", help="输出根目录（默认与 --css-dir 相同）")
    ap.add_argument("--out-report", default=os.path.join(".ui-skin-build", "split_report.json"))
    args = ap.parse_args()

    out_root = args.out_dir or args.css_dir
    layout_dir = os.path.join(out_root, "core", "layout")
    legacy_dir = os.path.join(out_root, "_legacy")
    os.makedirs(layout_dir, exist_ok=True)
    os.makedirs(legacy_dir, exist_ok=True)
    os.makedirs(os.path.dirname(args.out_report) or ".", exist_ok=True)

    report = {"files": {}, "unknown_props": [], "root_token_files": []}
    unknown = set()
    token_text = [
        "/* 临时文件：旧 echo-ui.css 里的 :root 变量块，原样搬过来的。",
        "   新的契约 token 全部接上、且旧视觉层清空之后，这个文件会被删除。 */",
        "@layer tokens {",
    ]
    inventory = {}

    for name in ORDER:
        src = os.path.join(args.css_dir, name + ".css")
        with open(src, encoding="utf-8") as f:
            text = f.read()
        nodes = C.parse(text)
        roots, nodes = pull_root_tokens(nodes)
        for r in roots:
            token_text.append("/* ---- 来自 %s.css ---- */" % name)
            token_text.append("".join([r.prelude + " {\n", "\n".join(C.emit_decls(r.decls)), "\n}"]))
            report["root_token_files"].append(name)

        s_nodes = split_nodes(nodes, "S", unknown)
        v_nodes = split_nodes(nodes, "V", unknown)

        def header(title, layer, note):
            return ["/* ============================================================",
                    "   %s" % title,
                    "   %s" % note,
                    "   由 tools/ui_skin/css_split.py 从旧 %s.css 机械拆出；" % name,
                    "   本文件里的规则都在 @layer %s 里。" % layer,
                    "   ============================================================ */",
                    "@layer %s {" % layer]

        layout = header("结构层 · " + name, "structure", "只管位置、尺寸、排列、层级；不出现颜色/字体/圆角/阴影。")
        layout.append(C.to_text(s_nodes) if s_nodes else "  /* （这个文件没有结构声明） */")
        layout.append("}")
        layout_text = "\n".join(layout) + "\n"
        with open(os.path.join(layout_dir, name + ".css"), "w", encoding="utf-8", newline="\n") as f:
            f.write(layout_text)

        legacy = header("旧视觉层 · " + name, "legacy", "临时文件：旧配色/字体/圆角/阴影/动效，逐块被新设计替换后删除。")
        legacy.append(C.to_text(v_nodes) if v_nodes else "  /* （这个文件没有视觉声明） */")
        legacy.append("}")
        legacy_text = "\n".join(legacy) + "\n"
        with open(os.path.join(legacy_dir, name + ".css"), "w", encoding="utf-8", newline="\n") as f:
            f.write(legacy_text)

        inv = []
        for nd in nodes:
            if isinstance(nd, C.Rule):
                s, v = split_decls(nd.decls, set())
                inv.append({"sel": nd.prelude, "struct": [d.text() for d in s], "vis": [d.text() for d in v]})
        inventory[name] = {"rules": len(inv), "selectors": inv}
        report["files"][name] = {
            "结构规则": len(s_nodes), "视觉规则": len(v_nodes),
            "结构行": layout_text.count("\n"), "视觉行": legacy_text.count("\n"),
            "!important": sum(1 for nd in s_nodes + v_nodes for d in getattr(nd, "decls", []) if d.important),
        }

    token_text.append("}")
    with open(os.path.join(out_root, "core", "_legacy-tokens.css"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(token_text) + "\n")

    report["unknown_props"] = sorted(unknown)
    with open(args.out_report, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    inv_path = os.path.splitext(args.out_report)[0] + "_inventory.json"
    with open(inv_path, "w", encoding="utf-8") as f:
        json.dump(inventory, f, ensure_ascii=False, indent=1)

    for name in ORDER:
        r = report["files"][name]
        print("%-12s 结构 %4d 条规则 / %4d 行   视觉 %4d 条规则 / %4d 行   !important %d" % (
            name, r["结构规则"], r["结构行"], r["视觉规则"], r["视觉行"], r["!important"]))
    print("变量块来自：", ", ".join(report["root_token_files"]) or "（无）")
    print("没归类的属性：", ", ".join(report["unknown_props"]) or "（无）")
    print("清单：", inv_path)


if __name__ == "__main__":
    main()
