#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 样式契约检查

保证「换皮肤只改 token」这条规矩不被慢慢写坏。检查六件事：

  A 层归位   frontend/css 与 frontend/skins 里的每条规则都必须写在具名 @layer 里
  B 骨架纯净 css/core/layout/*.css（structure 层）不得出现颜色/圆角/阴影/字体等视觉字面量
  C 组件纯净 css/components/*.css 与各皮肤 components.css 不得写死颜色；
             用到的 var(--x) 必须是契约 token、本层自己声明的局部变量、或 JS 注入的已知局部变量
  D 皮肤齐全 每个皮肤声明支持的明暗档，其 tokens.css 都要把【必填】token 给全
  E 迁移收尾 css/_legacy/ 与 css/core/_legacy-tokens.css 还在 = 迁移没做完（--strict 下算失败）
  F 皮肤钩子 皮肤样式里用到的类名必须在应用里找得到（--strict 下找不到算失败）

用法：
  python tools/ui_skin/skin_lint.py             # 检查
  python tools/ui_skin/skin_lint.py --strict    # 旧视觉层还在也算失败（收尾验收用）
退出码：0 全部通过；1 有错误（警告不影响退出码，用 --warn-as-error 提升）
"""
import argparse
import glob
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cssparse

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CSS = os.path.join(ROOT, "frontend", "css")
SKINS = os.path.join(ROOT, "frontend", "skins")

# 业务 JS 会往元素上写的局部变量（样式里可以放心读）
# 以及设置「外观」页皮肤卡片上写的 --p-app / --p-surface / --p-accent / --p-ink（那张卡片对应皮肤的配色，来自登记表）
JS_LOCAL_VARS = {"--fill", "--rail", "--sp", "--speaker-color", "--dot", "--sp-ink",
                  "--p-app", "--p-surface", "--p-accent", "--p-ink", "--ipw-inv-scale"}

# structure 层里不允许出现的视觉属性（前缀匹配 + 精确名）
VISUAL_EXACT = set("""color background background-color background-image border-color border-top-color
border-right-color border-bottom-color border-left-color outline outline-color box-shadow
text-shadow font font-family font-size font-weight font-style font-variant letter-spacing line-height
border-radius fill stroke opacity filter backdrop-filter transition transition-property transition-duration
transition-timing-function transition-delay animation animation-name animation-duration text-decoration
-webkit-text-fill-color -webkit-text-stroke scrollbar-color caret-color column-rule image-rendering""".split())
VISUAL_PREFIX = ("border-", "outline-", "box-shadow", "text-", "font-", "scrollbar-", "animation-", "transition-", "background-")
# 这些带同样前缀但其实是排版 / 表格结构，骨架层可以用
STRUCT_OK = set("""border-width border-style border-top-width border-right-width border-bottom-width border-left-width
border-top-style border-right-style border-bottom-style border-left-style outline-style outline-width outline-offset
font-synthesis text-align text-align-last text-overflow text-indent text-wrap text-underline-offset
border-collapse border-spacing""".split())

REQUIRED_LIGHT = """--bg-app --bg-surface --bg-sunken --bg-raised --bg-rail --fg-rail --fg-rail-active --rail-hover
--bg-inverse --fg-inverse --fg-1 --fg-2 --fg-3 --fg-disabled --fg-on-accent --accent --accent-2
--ok --warn --danger --info --line-1 --line-2 --hover --press""".split()
REQUIRED_DARK = list(REQUIRED_LIGHT)

HEX = re.compile(r"(?<![\\w&])#[0-9a-fA-F]{3,8}(?![\\w])")
COLOR_FN = re.compile(r"\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|light-dark)\(", re.I)
NAMED = re.compile(r"(?<![\\w-])(white|black|red|green|blue|yellow|orange|purple|gray|grey|pink|brown|cyan|magenta|gold|silver|beige|ivory|navy|teal|olive|maroon|lime|aqua|fuchsia|coral|tomato|crimson|indigo|violet|snow|smoke)(?![\\w-])", re.I)
VAR_USE = re.compile(r"var\(\s*(--[A-Za-z0-9_-]+)")


def strip_urls(s):
    return re.sub(r"url\([^)]*\)", "url()", s)


def selectors_of(rule):
    return [s.strip() for s in rule.prelude.split(",")] if rule.prelude else []


class Report:
    def __init__(self, warn_error):
        self.errors, self.warnings = [], []
        self.warn_error = warn_error

    def err(self, where, msg):
        self.errors.append("%s：%s" % (where, msg))

    def warn(self, where, msg):
        if self.warn_error:
            self.err(where, msg)
        else:
            self.warnings.append("%s：%s" % (where, msg))


def parse_file(path):
    text = open(path, encoding="utf-8").read()
    return cssparse.parse(text)


def walk(node, layers, path, rep, out, reduced=False):
    """递归遍历：out(layer_stack, rule_or_decl_at, reduced)。同时做 A 层归位检查。"""
    if isinstance(node, cssparse.Rule):
        if not layers:
            rep.err(path, "A 规则不在具名层里：%s" % " ".join(node.prelude.split())[:80])
        out(layers, node, reduced)
        return
    if isinstance(node, cssparse.AtStmt):
        if node.raw.strip().startswith("@import") and "layer(" not in node.raw.replace(" ", ""):
            # 皮肤入口允许 @import 自带 @layer 的文件；这里不报错，由被引入文件保证
            return
        return
    if isinstance(node, cssparse.AtBlock):
        if node.name == "layer":
            name = " ".join((node.prelude or "").split())
            if node.children is None:          # @layer a, b; 语句
                return
            for c in node.children or []:
                walk(c, layers + [name], path, rep, out, reduced)
            for d in node.decls or []:
                if not layers and name:
                    pass  # @layer x { decl } 少见，交给 B/C 判断
            return
        if node.name in ("media", "supports", "container", "scope", "document", "starting-style"):
            next_reduced = reduced or (node.name == "media" and "prefers-reduced-motion" in (node.prelude or ""))
            for c in node.children or []:
                walk(c, layers, path, rep, out, next_reduced)
            for d in node.decls or []:
                out(layers, d, next_reduced)
            return
        # keyframes / font-face / property / counter-style：不检查
        return


def rel(p):
    return os.path.relpath(p, ROOT).replace("\\", "/")


# ---------------- B 骨架层 ----------------
def check_structure(rep):
    files = sorted(glob.glob(os.path.join(CSS, "core", "layout", "*.css")))
    if not files:
        rep.err("css/core/layout", "找不到骨架层文件")
    for path in files:
        def out(layers, item, reduced=False, path=path):
            decls = item.decls if isinstance(item, cssparse.Rule) else [item]
            for d in decls:
                p, v = d.prop.lower(), d.value
                if p.startswith("--"):
                    if HEX.search(v) or COLOR_FN.search(strip_urls(v)):
                        rep.err(rel(path), "B 骨架层变量不得是颜色：%s: %s" % (d.prop, " ".join(v.split())[:50]))
                    continue
                if p.startswith("text-") and not p.startswith(("text-shadow", "text-decoration", "text-emphasis", "text-fill", "text-stroke")):
                    continue  # text-align / text-overflow / text-indent 属于排版结构
                if p.lower() == "z-index" and re.fullmatch(r"\d+", v.strip()) and int(v.strip()) >= 100:
                    rep.err(rel(path), "B 骨架层不得硬编码 z-index >= 100（%s），请使用 var(--z-*)" % v.strip())
                if p in VISUAL_EXACT or (p.startswith(VISUAL_PREFIX) and p not in STRUCT_OK):
                    rep.err(rel(path), "B 骨架层出现视觉属性 %s: %s（应放组件层）" % (d.prop, " ".join(v.split())[:40]))
        for n in parse_file(path):
            walk(n, [], rel(path), rep, out)


# ---------------- 契约 token 名单 ----------------
def contract_tokens():
    names = set()
    for path in [os.path.join(CSS, "core", "tokens.css")] + glob.glob(os.path.join(SKINS, "*", "tokens.css")):
        if not os.path.isfile(path):
            continue
        text = open(path, encoding="utf-8").read()
        names.update(re.findall(r"(--[A-Za-z0-9_-]+)\s*:", text))
    return names


def declared_vars(paths):
    names = set()
    for path in paths:
        text = open(path, encoding="utf-8").read()
        text = cssparse.strip_comments(text) if hasattr(cssparse, "strip_comments") else text
        names.update(re.findall(r"(--[A-Za-z0-9_-]+)\s*:", text))
    return names


# ---------------- C 组件层 ----------------
def check_components(rep, tokens):
    files = sorted(glob.glob(os.path.join(CSS, "components", "*.css"))) + sorted(glob.glob(os.path.join(SKINS, "*", "components.css")))
    for path in files:
        own = declared_vars([path])
        skin = "/skins/" in path.replace("\\", "/")
        allowed = tokens | own | JS_LOCAL_VARS
        # 皮肤可以把契约指向自己的色板（--ux-*）：允许引用本皮肤 tokens.css 里声明的名字；
        # 也允许引用本皮肤 enhance.js 用 setProperty('--x') 往元素上写的局部变量
        if skin:
            tdir = os.path.dirname(path)
            for t in glob.glob(os.path.join(tdir, "tokens.css")) + glob.glob(os.path.join(tdir, "vendor", "*.css")):
                allowed |= declared_vars([t])
            enh = os.path.join(tdir, "enhance.js")
            if os.path.isfile(enh):
                allowed |= set(re.findall(r"setProperty\(\s*['\"](--[A-Za-z0-9_-]+)['\"]", open(enh, encoding="utf-8").read()))
        important = [0]

        def out(layers, item, reduced=False, path=path, allowed=allowed, important=important):
            decls = item.decls if isinstance(item, cssparse.Rule) else [item]
            for d in decls:
                v = strip_urls(d.value)
                if d.important and not reduced:
                    important[0] += 1
                p = d.prop.lower()
                is_color_prop = p in ("color", "background", "background-color", "border-color", "fill", "stroke", "outline-color", "box-shadow", "text-shadow", "caret-color", "scrollbar-color") or p.startswith("border-") and p.endswith("-color")
                if not skin and is_color_prop:
                    if HEX.search(v) or COLOR_FN.search(v):
                        rep.err(rel(path), "C 组件层写死颜色 %s: %s（请用契约 token）" % (d.prop, " ".join(v.split())[:50]))
                    elif NAMED.search(re.sub(r"var\([^)]*\)|transparent|currentColor|none", "", v)):
                        rep.err(rel(path), "C 组件层写死颜色名 %s: %s" % (d.prop, " ".join(v.split())[:50]))
                if p == "z-index" and re.fullmatch(r"\d+", v.strip()) and int(v.strip()) >= 100:
                    rep.err(rel(path), "C 组件层不得硬编码 z-index >= 100（%s），请使用 var(--z-*)" % v.strip())
                for name in VAR_USE.findall(v):
                    if name not in allowed:
                        rep.err(rel(path), "C 引用了未知变量 %s（%s: %s）——不是契约 token，也不是本层声明的局部变量" % (name, d.prop, " ".join(v.split())[:40]))
        for n in parse_file(path):
            walk(n, [], rel(path), rep, out)
        if important[0]:
            rep.warn(rel(path), "!important ×%d（层序下会反转优先级，尽量别用）" % important[0])


# ---------------- A + D + E ----------------
def check_layers_everywhere(rep):
    pats = [os.path.join(CSS, "**", "*.css"), os.path.join(SKINS, "**", "*.css")]
    seen = set()
    for pat in pats:
        for path in glob.glob(pat, recursive=True):
            if path in seen or os.sep + "_legacy" + os.sep in path or path.endswith("_legacy-tokens.css") or "skins" + os.sep + "_" in path:
                continue
            seen.add(path)
            if path.endswith("reset.css") and "core" in path:
                continue  # reset.css 只有层顺序语句
            for n in parse_file(path):
                walk(n, [], rel(path), rep, lambda layers, item, reduced=False: None)


def check_skins(rep):
    metas = sorted(glob.glob(os.path.join(SKINS, "*", "skin.json")))
    if not metas:
        rep.err("frontend/skins", "一个皮肤都没有")
    for meta in metas:
        sid = os.path.basename(os.path.dirname(meta))
        if sid.startswith("_"):
            continue
        tpath = os.path.join(os.path.dirname(meta), "tokens.css")
        text = open(tpath, encoding="utf-8").read()
        # 按亮 / 暗两块切开
        def block(sel):
            m = re.search(re.escape(sel) + r"\s*\{", text)
            if not m:
                return ""
            i = m.end()
            depth, j = 1, i
            while j < len(text) and depth:
                depth += text[j] == "{"
                depth -= text[j] == "}"
                j += 1
            return text[i:j]
        schemes = []
        try:
            import json
            schemes = json.load(open(meta, encoding="utf-8")).get("schemes", [])
        except Exception as e:
            rep.err(rel(meta), "skin.json 读不出来：%s" % e)
        light = block(":root")
        dark = block(':root[data-theme="dark"]')
        if "light" in schemes:
            miss = [t for t in REQUIRED_LIGHT if not re.search(re.escape(t) + r"\s*:", light)]
            if miss:
                rep.err(rel(tpath), "D 亮色缺必填 token：%s" % " ".join(miss))
        if "dark" in schemes:
            miss = [t for t in REQUIRED_DARK if not re.search(re.escape(t) + r"\s*:", dark)]
            if miss:
                rep.err(rel(tpath), "D 暗色缺必填 token：%s" % " ".join(miss))


# ---------------- F 皮肤钩子 ----------------
# 皮肤的 components.css / enhance.js 是靠「类名」挂到应用上的。应用这边一改名，皮肤那条规则就会
# 悄悄失效——不报错，只是不生效。所以查一遍：皮肤样式里用到的每个类名，
# 必须在应用里找得到（index.html、业务 JS、基础层 CSS），或者是这个皮肤自己的 enhance.js / vendor 创建出来的。
# 以后做大改版皮肤（整套控件形态都换的那种）时，应用重构类名会被这条立刻拦住。
FRONT = os.path.dirname(CSS)
CLASS_IN_SELECTOR = re.compile(r"\.(?![0-9])([A-Za-z_][A-Za-z0-9_-]*)")
WORD_CLASS = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*$")
QUOTED = re.compile(r"'([^'\n]*)'|\"([^\"\n]*)\"")


def _tokens_of(text):
    """一段源码里的类名：字符串字面量里的各个单词（'is-drag'），以及字符串里嵌着的 class="…"（enhance.js 用 innerHTML 插节点）。"""
    for a, b in QUOTED.findall(text):
        s = a or b
        for m in re.finditer(r"class=\\?[\"'`]([^\"'`\\]*)", s):
            for tok in m.group(1).split():
                if WORD_CLASS.match(tok):
                    yield tok
        for tok in s.split():
            if WORD_CLASS.match(tok):
                yield tok


def app_class_names():
    """应用里出现过的全部类名，以及「运行时拼出来的类名前缀」（如 kind- blk- char-，后面接的是数据）。"""
    names, prefixes = set(), set()
    srcs = [os.path.join(FRONT, "index.html")] + sorted(glob.glob(os.path.join(FRONT, "js", "*.js")))
    for p in srcs:
        if not os.path.isfile(p):
            continue
        t = open(p, encoding="utf-8").read()
        for m in re.finditer(r"class=\\?[\"'`]([^\"'`\\]*)", t):     # 模板里的 class="…"（可能夹着 ${}）
            for tok in m.group(1).split():
                if WORD_CLASS.match(tok):
                    names.add(tok)
        for m in re.finditer(r"class(?:List)?\.(?:add|remove|toggle|contains|replace)\(([^)]*)\)", t):
            names.update(_tokens_of(m.group(1)))
        for m in re.finditer(r"className\s*=\s*[\"'`]([^\"'`]*)[\"'`]", t):
            names.update(_tokens_of(m.group(1)))
        prefixes.update(re.findall(r"([A-Za-z]+)-\$\{", t))            # class="xxx-${数据}"
        prefixes.update(re.findall(r"[\"']([A-Za-z]+)-[\"']\s*\+", t))  # 'xxx-' + 数据
    for p in sorted(glob.glob(os.path.join(CSS, "core", "layout", "*.css"))) + sorted(glob.glob(os.path.join(CSS, "components", "*.css"))):
        t = re.sub(r"/\*.*?\*/", "", open(p, encoding="utf-8").read(), flags=re.S)
        for sel in re.findall(r"([^{}]+)\{", t):
            names.update(CLASS_IN_SELECTOR.findall(sel))
    return names, set(p + "-" for p in prefixes)


def check_skin_hooks(rep, strict):
    app, data_prefixes = app_class_names()
    for cssfile in sorted(glob.glob(os.path.join(SKINS, "*", "*.css"))):   # 只查皮肤根目录的样式，vendor/ 不查
        sid = os.path.basename(os.path.dirname(cssfile))
        if sid.startswith("_"):
            continue
        home = os.path.dirname(cssfile)
        own = set()
        enh = os.path.join(home, "enhance.js")
        if os.path.isfile(enh):
            own.update(_tokens_of(open(enh, encoding="utf-8").read()))
        for v in glob.glob(os.path.join(home, "vendor", "*.css")):
            vt = re.sub(r"/\*.*?\*/", "", open(v, encoding="utf-8").read(), flags=re.S)
            vt = re.sub(r"@import[^;]*;|url\([^)]*\)", "", vt)
            own.update(CLASS_IN_SELECTOR.findall(vt))
        t = re.sub(r"/\*.*?\*/", "", open(cssfile, encoding="utf-8").read(), flags=re.S)
        t = re.sub(r"@import[^;]*;|url\([^)]*\)", "", t)
        used = set()
        for sel in re.findall(r"([^{}]+)\{", t):
            used.update(CLASS_IN_SELECTOR.findall(sel))
        miss = sorted(c for c in used - app - own if not c.startswith(tuple(data_prefixes)))
        if miss:
            msg = "F 皮肤引用了应用里找不到的类名（应用改名后这些规则会悄悄失效）：%s" % " ".join("." + m for m in miss)
            (rep.err if strict else rep.warn)(rel(cssfile), msg)


def check_legacy(rep, strict):
    left = sorted(glob.glob(os.path.join(CSS, "_legacy", "*.css")))
    tok = os.path.join(CSS, "core", "_legacy-tokens.css")
    if left or os.path.isfile(tok):
        msg = "E 迁移没收尾：旧视觉层还有 %d 个文件%s" % (len(left), "，旧变量块还在" if os.path.isfile(tok) else "")
        if strict:
            rep.err("css/_legacy", msg)
        else:
            rep.warn("css/_legacy", msg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--strict", action="store_true", help="旧视觉层还在也算失败")
    ap.add_argument("--warn-as-error", action="store_true")
    args = ap.parse_args()
    rep = Report(args.warn_as_error)
    check_layers_everywhere(rep)
    check_structure(rep)
    check_components(rep, contract_tokens())
    check_skins(rep)
    check_skin_hooks(rep, args.strict)
    check_legacy(rep, args.strict)
    for w in rep.warnings:
        print("警告  " + w)
    for e in rep.errors:
        print("错误  " + e)
    print("\n契约检查：%d 错误 / %d 警告" % (len(rep.errors), len(rep.warnings)))
    return 1 if rep.errors else 0


if __name__ == "__main__":
    sys.exit(main())
