#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从回声工坊源码 AST 抽取机器清单（媒体类型/参数/默认值/指令/正则/类方法）。

输出：tools/parity/echo_manifest.json
"""
import ast
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CORE = Path(__file__).resolve().parent / "echo_snapshot" / "core"
OUT = Path(__file__).resolve().parent / "echo_manifest.json"

FILES = [
    "Medias.py", "ScriptParser.py", "Regexs.py", "Motion.py", "Sprite.py",
    "FreePos.py", "ProjConfig.py", "FilePaths.py", "Utils.py", "OutputType.py",
    "UtilityImage.py", "Boardcast.py", "Exceptions.py", "Formulas.py",
]


def literal(node):
    try:
        return ast.literal_eval(node)
    except Exception:
        return "<expr:" + ast.unparse(node) + ">"


def signature(fn):
    a = fn.args
    names = [x.arg for x in (list(getattr(a, "posonlyargs", [])) + list(a.args) + list(a.kwonlyargs))]
    defaults = [None] * (len(names) - len(a.defaults)) + [literal(x) for x in a.defaults]
    return {n: d for n, d in zip(names, defaults)}


def class_assignments(node):
    out = {}
    for st in node.body:
        if isinstance(st, ast.Assign):
            for t in st.targets:
                if isinstance(t, ast.Name):
                    out[t.id] = literal(st.value)
    return out


def collect_type_assignments(tree, rel):
    out = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign):
            continue
        for t in node.targets:
            if (isinstance(t, ast.Subscript) and isinstance(t.value, ast.Name)
                    and t.value.id == "this_section" and isinstance(t.slice, ast.Constant)
                    and t.slice.value == "type"):
                try:
                    value = ast.literal_eval(node.value)
                except Exception:
                    continue
                if isinstance(value, str):
                    out.setdefault(value, []).append(f"{rel}:{node.lineno}")
    return out


def main():
    manifest = {
        "meta": {"source_root": "tools/parity/echo_snapshot/core", "files": FILES},
        "media_types": {},
        "media_params": {},
        "commands": {},
        "regex": {},
        "classes": {},
        "cmap": {},
    }
    trees = {}
    for name in FILES:
        path = CORE / name
        if not path.is_file():
            continue
        trees[name] = ast.parse(path.read_text(encoding="utf-8"), filename=name)

    sp = trees.get("ScriptParser.py")
    if sp:
        script_cls = next((n for n in sp.body if isinstance(n, ast.ClassDef) and n.name == "Script"), None)
        attrs = class_assignments(script_cls) if script_cls else {}
        positions = attrs.get("type_keyword_position", {}) or {}
        defaults = attrs.get("type_keyword_default", {}) or {}
        paths = attrs.get("type_path_keyword", {}) or {}
        media_cls = {}
        if script_cls:
            for st in script_cls.body:
                if isinstance(st, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "Media_type" for t in st.targets):
                    if isinstance(st.value, ast.Dict):
                        for k, v in zip(st.value.keys, st.value.values):
                            if isinstance(k, ast.Constant) and isinstance(v, ast.Name):
                                media_cls[k.value] = v.id
        for media, params in positions.items():
            manifest["media_types"][media] = {
                "source": f"ScriptParser.py:{script_cls.lineno if script_cls else 0}",
                "params": params,
                "defaults": defaults.get(media, []),
                "path_params": paths.get(media, []),
                "class": media_cls.get(media, media),
            }
            for p in params:
                manifest["media_params"].setdefault(p, []).append(media)
        for name, tree in trees.items():
            for cmd, locs in collect_type_assignments(tree, name).items():
                manifest["commands"].setdefault(cmd, []).extend(locs)

    rx = trees.get("Regexs.py")
    if rx:
        for st in rx.body:
            if isinstance(st, ast.Assign) and isinstance(st.targets[0], ast.Name) and st.targets[0].id.startswith("RE_"):
                manifest["regex"][st.targets[0].id] = {
                    "pattern": literal(st.value),
                    "source": f"Regexs.py:{st.lineno}",
                }

    md = trees.get("Medias.py")
    if md:
        for node in md.body:
            if isinstance(node, ast.ClassDef):
                methods = {}
                for st in node.body:
                    if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        methods[st.name] = {"signature": signature(st), "source": f"Medias.py:{st.lineno}"}
                manifest["classes"][node.name] = {
                    "source": f"Medias.py:{node.lineno}",
                    "methods": methods,
                    "attrs": class_assignments(node),
                }
                if node.name == "MediaObj":
                    manifest["cmap"] = class_assignments(node).get("cmap", {})

    manifest["counts"] = {
        "media_types": len(manifest["media_types"]),
        "media_params": len(manifest["media_params"]),
        "commands": len(manifest["commands"]),
        "regex": len(manifest["regex"]),
        "classes": len(manifest["classes"]),
        "cmap": len(manifest["cmap"]),
    }
    OUT.write_text(json.dumps(manifest, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
    print("已生成", OUT)
    print(manifest["counts"])


if __name__ == "__main__":
    main()
