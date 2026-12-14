#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 极简 CSS 解析器（纯标准库）

用途：给「拆层工具」「契约检查」用。只认下面这几种东西，够用为止：
  - 普通规则        selector { prop: value; }
  - 嵌套型 @ 规则   @media / @supports / @container / @layer / @scope
  - 声明型 @ 规则   @font-face / @page
  - 原样保留的      @keyframes（内部不动）
  - 语句型 @ 规则   @import / @charset

不支持的写法（CSS 嵌套、@property 之外的新语法）会直接报错，不猜。
"""
import re


class Comment:
    def __init__(self, text):
        self.text = text


class AtStmt:
    """以分号结尾的 @ 语句，原样保留。"""

    def __init__(self, raw):
        self.raw = raw


class Decl:
    def __init__(self, prop, value, important):
        self.prop = prop
        self.value = value
        self.important = important

    def text(self):
        return "%s: %s%s" % (self.prop, self.value, " !important" if self.important else "")


class Rule:
    def __init__(self, prelude, decls, lead=()):
        self.prelude = prelude
        self.decls = list(decls)
        self.lead = list(lead)  # 紧挨在规则前面的注释


class AtBlock:
    """带花括号的 @ 规则。"""

    def __init__(self, name, prelude, lead=()):
        self.name = name  # 不带 @，小写
        self.prelude = prelude
        self.children = []  # 嵌套型：子规则
        self.decls = []  # 声明型：声明
        self.raw = ""  # 其余（keyframes）：整块原文
        self.lead = list(lead)


NESTED = ("media", "supports", "container", "layer", "scope", "document", "starting-style")
DECL_AT = ("font-face", "page", "property", "counter-style")


def strip_comments(text):
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


def _scan(s, i, stops):
    """从 i 扫到串尾，遇到深度为 0 的 stops 字符就停。返回 (下标, 字符或 '')。
    括号、字符串、注释里的内容都不算。"""
    depth = 0
    n = len(s)
    while i < n:
        c = s[i]
        if c == "/" and s.startswith("/*", i):
            j = s.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in "\"'":
            j = i + 1
            while j < n and s[j] != c:
                if s[j] == "\\":
                    j += 1
                j += 1
            i = j + 1
            continue
        if c in "([":
            depth += 1
        elif c in ")]":
            depth -= 1
        elif depth == 0 and c in stops:
            return i, c
        i += 1
    return i, ""


def _match_brace(s, open_idx):
    """s[open_idx] 是 '{'，返回配对的 '}' 下标。"""
    depth = 1
    n = len(s)
    i = open_idx + 1
    while i < n:
        c = s[i]
        if c == "/" and s.startswith("/*", i):
            j = s.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in "\"'":
            j = i + 1
            while j < n and s[j] != c:
                if s[j] == "\\":
                    j += 1
                j += 1
            i = j + 1
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    raise ValueError("花括号没有配对，位置 %d 附近" % open_idx)


def parse_decls(body):
    out = []
    i = 0
    n = len(body)
    while i < n:
        j, _ = _scan(body, i, ";")
        raw = strip_comments(body[i:j]).strip()
        i = j + 1
        if not raw:
            continue
        k, _ = _scan(raw, 0, ":")
        if k >= len(raw):
            raise ValueError("认不出的声明：" + raw[:60])
        prop = raw[:k].strip().lower()
        value = raw[k + 1:].strip()
        important = bool(re.search(r"!\s*important\s*$", value, re.I))
        if important:
            value = re.sub(r"!\s*important\s*$", "", value, flags=re.I).rstrip()
        out.append(Decl(prop, value, important))
    return out


def _looks_like_decls(body):
    s = strip_comments(body).strip()
    if not s:
        return True
    _, stop = _scan(s, 0, "{;}")
    return stop != "{"


def parse(text):
    """把一段样式表文本解析成节点列表。"""
    nodes = []
    s = text
    i = 0
    n = len(s)
    pending = []
    while i < n:
        while i < n:
            if s[i].isspace():
                i += 1
            elif s.startswith("/*", i):
                j = s.find("*/", i + 2)
                j = n if j < 0 else j + 2
                pending.append(s[i:j].strip())
                i = j
            else:
                break
        if i >= n:
            break
        j, stop = _scan(s, i, "{;}")
        if stop == ";" or stop == "":
            stmt = strip_comments(s[i:j + 1]).strip()
            if not stmt.startswith("@"):
                raise ValueError("样式表顶层出现了裸声明：" + stmt[:60])
            nodes.append(AtStmt(stmt))
            pending = []
            i = j + 1
            continue
        prelude = " ".join(strip_comments(s[i:j]).split())
        k = _match_brace(s, j)
        body = s[j + 1:k]
        if prelude.startswith("@"):
            name = re.match(r"@([-\w]+)", prelude).group(1).lower()
            blk = AtBlock(name, prelude, pending)
            if name in DECL_AT:
                blk.decls = parse_decls(body)
            elif name in NESTED:
                if _looks_like_decls(body):
                    blk.decls = parse_decls(body)
                else:
                    blk.children = parse(body)
            else:
                blk.raw = body
            nodes.append(blk)
        else:
            nodes.append(Rule(prelude, parse_decls(body), pending))
        pending = []
        i = k + 1
    return nodes


def _fmt_value(value):
    v = re.sub(r"\s*\n\s*", " ", value).strip()
    if len(v) > 72 and "," in v and "url(" not in v:
        parts = []
        depth = 0
        cur = ""
        for ch in v:
            if ch in "([":
                depth += 1
            elif ch in ")]":
                depth -= 1
            if ch == "," and depth == 0:
                parts.append(cur)
                cur = ""
            else:
                cur += ch
        parts.append(cur)
        v = (",\n      ").join(p.strip() for p in parts)
    return v


def emit_decls(decls, indent="  "):
    out = []
    for d in decls:
        line = "%s%s: %s%s;" % (indent, d.prop, _fmt_value(d.value), " !important" if d.important else "")
        out.append(line)
    return out


def emit_lead(node, out):
    for c in node.lead:
        out.append(c if "\n" not in c else "\n".join("    " + x.strip() for x in c.splitlines()))


def emit(node, out):
    """把节点序列化成行列表。"""
    if isinstance(node, Comment):
        out.append(node.text)
    elif isinstance(node, AtStmt):
        out.append(node.raw)
    elif isinstance(node, Rule):
        emit_lead(node, out)
        if node.decls:
            out.append("%s {" % node.prelude)
            out.extend(emit_decls(node.decls))
            out.append("}")
        else:
            out.append("%s { }" % node.prelude)
    elif isinstance(node, AtBlock):
        emit_lead(node, out)
        out.append("%s {" % node.prelude)
        if node.decls:
            out.extend(emit_decls(node.decls))
        elif node.children:
            for c in node.children:
                emit(c, out)
        elif node.raw.strip():
            out.extend("    " + x.rstrip() for x in node.raw.strip("\n").splitlines())
        out.append("}")


def to_text(nodes):
    out = []
    for nd in nodes:
        emit(nd, out)
        out.append("")
    while out and out[-1] == "":
        out.pop()
    return "\n".join(out) + "\n"
