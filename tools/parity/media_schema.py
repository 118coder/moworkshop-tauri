#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""共享的媒体定义归一化 schema。

Echo 端与摸工坊端都把「媒体定义文本」解析成同一结构：
  {name: {class, args: {参数: 规范化值}}}
然后由 parity_diff 逐参数比对。这是厘米级复刻的核心锚点：
Echo 清单里 17 个媒体类、56 个参数、5 个 cmap 键都能在这里逐项验证。

规范化规则（消除两端无害的表示差异，只保留语义）：
- 数值元组/列表统一成 list（(100,200) == [100,200]）
- bool 统一成 True/False（Echo 用 true/false 字面）
- 字符串去掉包裹引号
- 默认参数保留（两端都从「源码写了什么」取，不套默认值）
"""
import re

# Echo MediaObj.cmap 内置色键；filepath 命中这些时两端都视作「空图/纯色」语义键
CMAP_KEYS = {"black", "white", "greenscreen", "notetext", "empty"}

# 少数媒体类允许位置参数（无 key=），按构造签名顺序补参数名。
# 目前仅 Pos/FreePos（Echo 官方写法 Pos(100,100)）；其余类用例统一用 key=value。
POSITIONAL_ARGS = {
    "Pos": ["pos"],
    "FreePos": ["pos"],
}

_MEDIA_DEF_RE = re.compile(r"^\s*(\w+)\s*=\s*(\w+)\s*\((.*)\)\s*$")
_ARG_SPLIT = re.compile(r",(?=\s*[\w\[\('\-])")
_KV_RE = re.compile(r"^\s*(\w+)\s*=\s*(.*?)\s*$")


def _scalar(text):
    t = text.strip()
    if not t:
        return t
    if t.startswith("$") and len(t) > 1:
        # 我方内部用 $ 前缀标记媒体引用（$头），Echo 直接用媒体名；归一化去掉。
        t = t[1:].strip()
    low = t.lower()
    if low == "true":
        return True
    if low == "false":
        return False
    if low in ("none", "na", "nan"):
        return low
    # 引号字符串
    if len(t) >= 2 and t[0] == t[-1] and t[0] in "\"'":
        return t[1:-1]
    # 纯数字
    if re.fullmatch(r"-?\d+", t):
        return int(t)
    if re.fullmatch(r"-?\d*\.\d+([eE]-?\d+)?", t):
        return float(t)
    # 元组 / 列表：递归解析成 list，与 JSON 数组同构（消除表示差异）
    if (t.startswith("(") and t.endswith(")")) or (t.startswith("[") and t.endswith("]")):
        inner = t[1:-1].strip()
        if not inner:
            return []
        # 按顶层逗号拆分（忽略更深层括号）
        parts, depth, buf = [], 0, ""
        for ch in inner:
            if ch in "([{":
                depth += 1
            elif ch in ")]}":
                depth -= 1
            if ch == "," and depth == 0:
                parts.append(buf)
                buf = ""
            else:
                buf += ch
        if buf.strip():
            parts.append(buf)
        return [_scalar(p) for p in parts if p.strip()]
    # 其它表达式（Text() 等）：统一空格后作为字符串保留
    return re.sub(r"\s+", "", t)


def parse_media_defs(text):
    """把媒体定义文本解析成 {name: {class, args}}。"""
    out = {}
    for line in (text or "").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = _MEDIA_DEF_RE.match(line)
        if not m:
            continue
        name, cls, body = m.group(1), m.group(2), m.group(3)
        args = {}
        # 简单拆分：按顶层逗号（忽略括号内逗号）
        depth = 0
        buf = ""
        parts = []
        for ch in body:
            if ch in "([{":
                depth += 1
            elif ch in ")]}":
                depth -= 1
            if ch == "," and depth == 0:
                parts.append(buf)
                buf = ""
            else:
                buf += ch
        if buf.strip():
            parts.append(buf)
        positional = []
        for part in parts:
            kv = _KV_RE.match(part)
            if kv:
                key, val = kv.group(1), kv.group(2)
                args[key] = _scalar(val)
            elif part.strip():
                positional.append(part.strip())
        # 位置参数按签名补名：
        # Pos/FreePos 是可变位置参（*argpos），Echo 内部合成一个 pos=(x,y)，
        # 我方 list_media 也回显成 pos=[x,y]，故把全部位置参合并为一个 list。
        names = POSITIONAL_ARGS.get(cls, [])
        if names and positional:
            if cls in ("Pos", "FreePos"):
                args[names[0]] = [_scalar(v) for v in positional]
            else:
                for idx, val in enumerate(positional):
                    if idx < len(names):
                        args[names[idx]] = _scalar(val)
        out[name] = {"class": cls, "args": args}
    return out


def from_list_media(items):
    """把我方 list_media 的 [{name,type,args}] 转成同构 {name:{class,args}}。"""
    out = {}
    for it in items or []:
        name = it.get("name")
        if not name:
            continue
        out[name] = {
            "class": it.get("type", it.get("class", "")),
            "args": {k: _scalar(v) if isinstance(v, str) else _norm_json(v) for k, v in (it.get("args") or {}).items()},
        }
    return out


def _norm_json(v):
    if isinstance(v, list):
        return [_norm_json(x) for x in v]
    if isinstance(v, dict):
        return {k: _norm_json(x) for k, x in v.items()}
    if isinstance(v, str) and v.startswith("$") and len(v) > 1:
        # 我方内部用 $ 前缀标记媒体引用（如 $头），Echo 直接用媒体名；归一化去掉。
        return v[1:]
    return v
