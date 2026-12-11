#!/usr/bin/env python
# coding: utf-8
"""TAE 上下文判定 parity 探针：直接回放**原版源码** `parse_up_down_stream`。

为什么不用 `import core.GUI_Snippets`：该模块 import 时依赖 tkinter / ttkbootstrap /
chlorophyll / pandas（本机只装了 tkinter），并且会 `chdir` + 读 assets 里的 xml 模板。
所以这里用 `ast` 从 `回声工坊源码参考/core/GUI_Snippets.py` 里**原样抽出**
`RGLSnippets.parse_up_down_stream` 的函数体，`compile` 后喂一个假的 `self`
（只实现 `curser_idx`、`codeview.get`、`init_snippets_options`），
跑的是原版正则分支本尊，没有任何重写。

用法：
    cd "E:/网页小工具/摸工坊"
    python tools/parity/tae_probe.py            # 跑矩阵，打印 PASS/FAIL
    python tools/parity/tae_probe.py --dump     # 只打印原版判定结果

期望值列与 `crates/kernel/tests/snippets_context.rs` 的
`context_matrix_matches_python_original` 一一对应；canonical 记法见 `canon()`。
"""
from __future__ import annotations

import ast
import re
import sys
import types
from pathlib import Path

SRC = Path("E:/网页小工具/摸工坊/回声工坊源码参考/core/GUI_Snippets.py")


# ---------------------------------------------------------------- 抽出原版函数
class FakeView:
    def __init__(self, line: str):
        self.line = line

    def get(self, a, b):  # 原版: self.codeview.get(f'{row}.0', f'{row}.end')
        assert a.endswith(".0") and b.endswith(".end"), (a, b)
        return self.line


class FakeSelf:
    """只满足 parse_up_down_stream 需要的接口。"""

    def __init__(self, line: str, col: int):
        self.curser_idx = f"1.{col}"
        self.codeview = FakeView(line)
        self.snippets_type = None
        self.kw_args = None

    def init_snippets_options(self, type_="command", **kw_args):
        self.snippets_type = type_
        self.kw_args = kw_args


def load_original():
    tree = ast.parse(SRC.read_text(encoding="utf-8"), filename=str(SRC))
    for node in tree.body:
        if isinstance(node, ast.ClassDef) and node.name == "RGLSnippets":
            for sub in node.body:
                if isinstance(sub, ast.FunctionDef) and sub.name == "parse_up_down_stream":
                    mod = ast.Module(body=[sub], type_ignores=[])
                    ast.fix_missing_locations(mod)
                    ns: dict = {"re": re, "types": types}
                    exec(compile(mod, str(SRC), "exec"), ns)
                    return ns["parse_up_down_stream"]
    raise SystemExit(f"没在 {SRC} 里找到 RGLSnippets.parse_up_down_stream")


# ---------------------------------------------------------------- 判定 + 归一化
def probe(fn, up: str, down: str):
    self_ = FakeSelf(up + down, len(up))  # col 是字符下标
    try:
        fn(self_)
    except Exception as exc:  # 原版有几处对空 downstream 取 [0] 会炸
        return f"EXC:{type(exc).__name__}", {}
    return self_.snippets_type, self_.kw_args or {}


def canon(type_, kw) -> str:
    """把原版的 (type_, kwargs) 归一化成与 Rust `ContextKind` 对得上的字符串。"""
    if type_ is None:
        return "none"
    if type_.startswith("EXC:"):
        return "EXC"
    if type_ == "charactor":
        return f"charactor dot={int(bool(kw.get('dot')))}"
    if type_ == "subtype":
        return f"subtype {kw.get('name')} dot={int(bool(kw.get('dot')))}"
    if type_ == "dot":
        return f"dot comma={int(bool(kw.get('comma')))} dot={int(bool(kw.get('dot')))}"
    if type_ == "audio":
        return f"audio asterisk={int(bool(kw.get('asterisk')))}"
    return type_


# ---------------------------------------------------------------- 用例矩阵
# (upstream, downstream, 期望 canonical)
CASES = [
    ("", "", "command"),
    ("[", "", "charactor dot=0"),
    ("[爱丽丝,", "", "charactor dot=0"),
    ("[爱丽丝,小明,", "", "charactor dot=0"),
    ("[爱丽丝,", ",小明", "charactor dot=0"),
    ("[爱丽丝.", "", "subtype 爱丽丝 dot=0"),
    ("[爱丽丝(2).", "", "subtype 爱丽丝(2) dot=0"),
    ("[爱丽丝", "：你好", "dot comma=1 dot=1"),
    ("[爱丽丝.脸红", "，下一句", "dot comma=1 dot=0"),
    ("[a,b,c", "x", "dot comma=0 dot=1"),
    ("<wait>:", "", "am_dur"),
    ("<background>:", "", "background"),
    ("<background><cross=20>:", "", "background"),
    ("<animation>:爱丽丝,", "", "animation"),
    ("<bubble>:", "", "bubble"),
    ("<BGM>:", "", "bgm"),
    ("[爱丽丝]:你好", "", "audio|tx_met"),
    ("[爱丽丝]:你好<cross=>", "", "audio asterisk=1"),
    ("[爱丽丝]:你好{轻音;*1.2}", "", "audio asterisk=0"),
    ("[爱丽丝]:你好", "{轻声}", "tx_met"),
    ("[爱丽丝]:你好{轻音;", "}", "am_dur"),
    ("[爱丽丝]:你好[", "]", "rich"),
    ("[爱丽丝]:你好[fg:", "]", "color"),
    ("[爱丽丝]:你好[bg:", "]", "color"),
    ("[爱丽丝]:你好[fs:", "]", "fontsize"),
    ("<clear>:", "", "chatwindow"),
    ("<set:", ">:", "set"),
    ("<set:am_dur_default>:", "", "am_dur"),
    ("<set:asterisk_pause>:", "", "am_dur"),
    ("<set:am_method_default>:", "", "ab_met"),
    ("<set:bg_method_default>:", "", "bg_met"),
    ("<set:tx_dur_default>:", "", "tx_dur"),
    ("<set:tx_method_default>:", "", "tx_met"),
    ("<set:formula>:", "", "formula"),
    ("<set:inline_method_apply>:", "", "inline"),
    ("<set:method_protocol>:", "", "protocol"),
    ("<set:speech_speed>:", "", "speed"),
    ("<set:nosuch_key>:", "", "none"),
    ("<move:", ">:", "move"),
    ("<move:bg>:(100,200)", "", "operator"),
    ("<move:bg>:", "", "posexp"),
    ("<move:bg>:(100,200)+(30,40)", "", "none"),
    ("<move:bg>:(100,200) + ", "", "posexp"),
    ("<table:", ">:", "charactor dot=1"),
    ("<table:爱丽丝.", ">:", "subtype 爱丽丝 dot=1"),
    ("<table:爱丽丝.害羞.", ">:", "columns"),
    ("<background>", ":", "bg_met"),
    ("<animation>", ":", "ab_met"),
    ("<bubble>", ":", "ab_met"),
    ("[爱丽丝]", ":", "ab_met"),
    ("[爱丽丝]", ":NA", "none"),
    ("[爱丽丝]<cross=", ">", "am_dur"),
    ("[爱丽丝]<w2w=", ">", "tx_dur"),
    ("[爱丽丝]<all=", ">", "tx_dur"),
    ("[爱丽丝]:", "", "none"),
    ("普通正文", "", "none"),
    # 原版会炸的两处（IndexError），单独看
    ("<background>", "", "EXC"),
    ("<animation>", "", "EXC"),
    ("<bubble>", "", "EXC"),
]


def main() -> int:
    fn = load_original()
    dump_only = "--dump" in sys.argv
    fails = 0
    for up, down, want in CASES:
        type_, kw = probe(fn, up, down)
        got = canon(type_, kw)
        ok = "PASS" if got == want else "FAIL"
        if dump_only or got != want:
            print(f"{ok} up={up!r:28} down={down!r:12} py={got!r:26} want={want!r}")
        if got != want:
            fails += 1
    print(f"\n{len(CASES) - fails}/{len(CASES)} 用例与原版一致，{fails} 例不一致")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
