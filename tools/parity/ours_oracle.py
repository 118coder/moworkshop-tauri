#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""摸工坊 oracle（parser 级）：把用例喂给 CLI compile，归一化成 Echo 同构 JSON。

用法：python tools/parity/ours_oracle.py tools/parity/cases/parser_basic.json out.json
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
sys.path.insert(0, str(PARITY))
from media_schema import from_list_media  # noqa: E402

CLI = Path(os.environ.get("MW_CLI", r"C:\Users\12290\.cargo-target-mw\debug\moworkshop.exe"))
TMP = ROOT / ".build-tmp"


def echo_type(seg):
    kind = seg.get("kind", "")
    if kind != "place":
        return kind
    m = re.match(r"^<(background|animation|bubble)>", seg.get("raw", ""))
    return m.group(1) if m else "place"


def main():
    case_path = Path(sys.argv[1]).resolve()
    out_path = Path(sys.argv[2]).resolve()
    case = json.loads(case_path.read_text(encoding="utf-8"))
    chars = case.get("chars", [])
    tsv = "Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n"
    for c in chars:
        tsv += "\t".join(str(c.get(k, default)) for k, default in [
            ("Name", ""), ("Subtype", "default"), ("Animation", "NA"), ("Bubble", "NA"),
            ("Voice", "NA"), ("SpeechRate", 0), ("PitchRate", 0)]) + "\n"
    doc = {"doc": {"rgl": case["rgl"], "media": case.get("media", ""), "chars": tsv}}
    TMP.mkdir(exist_ok=True)
    inp = TMP / ("parity_" + case["id"] + ".json")
    inp.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
    raw = subprocess.check_output([str(CLI), "compile", str(inp)], cwd=ROOT, text=True, encoding="utf-8")
    data = json.loads(raw)
    tl = data.get("timeline", {})
    statements = []
    for s in tl.get("segments", []):
        statements.append({"index": int(s.get("line", 0)) - 1, "type": echo_type(s)})

    # 媒体定义：用 CLI 的 list_media 工具读回解析后的媒体参数，
    # 与 Echo 端 md.Medias 的构造参数做同构比对（厘米级复刻核心锚点）。
    media_defs = {}
    try:
        lm_raw = subprocess.check_output(
            [str(CLI), "call", "list_media", "--project", str(inp), "--args", "{}"],
            cwd=ROOT, text=True, encoding="utf-8", stderr=subprocess.DEVNULL)
        lm = json.loads(lm_raw)
        media_defs = from_list_media(lm.get("media", []))
    except Exception as exc:  # 工具不可用时降级为空，差分会显式报缺失
        media_defs = {"__error__": str(exc)}

    # 实例语义快照：调用内核 media_semantics 工具，导出与 Echo md.Medias 同构的
    # class/scale/size/origin_size/pos/get_pos/line_distance（厘米级真实语义差分）。
    # 图片原图像素是客观事实，用 Pillow 读取后传给内核；缩放/几何规则仍由内核按 Echo 语义计算。
    image_sizes = {}
    echo_assets = PARITY / "echo_snapshot"
    try:
        from PIL import Image  # noqa: E402
        for m in json.loads(subprocess.check_output(
                [str(CLI), "call", "list_media", "--project", str(inp), "--args", "{}"],
                cwd=ROOT, text=True, encoding="utf-8", stderr=subprocess.DEVNULL)).get("media", []):
            fp = str((m.get("args") or {}).get("filepath", ""))
            if not fp or fp.lower() in {"empty", "black", "white", "greenscreen", "notetext", "none", "na"}:
                continue
            # 用例里的 ./assets/... 相对 Echo 快照根解析
            cand = (echo_assets / fp.lstrip("./")).resolve()
            if not cand.is_file():
                cand = (ROOT / fp.lstrip("./")).resolve()
            if cand.is_file():
                with Image.open(cand) as im:
                    image_sizes[m["name"]] = [im.width, im.height]
    except Exception:
        pass

    media_semantics = {}
    try:
        ms_args = json.dumps({"imageSizes": image_sizes}, ensure_ascii=False)
        ms_raw = subprocess.check_output(
            [str(CLI), "call", "media_semantics", "--project", str(inp), "--args", ms_args],
            cwd=ROOT, text=True, encoding="utf-8", stderr=subprocess.DEVNULL)
        media_semantics = json.loads(ms_raw).get("media", {})
    except Exception as exc:
        media_semantics = {"__error__": str(exc)}

    # 保留 $ 引用前缀的原始 media 定义：差分用归一化 media_defs（两端同构），
    # 关键帧反向渲染用 media_defs_raw（对象引用不能丢，否则 Bubble/Main_Text
    # 等引用参数会被降级成普通字符串，渲染出的媒体数量就对不上）。
    media_defs_raw = {}
    try:
        for m in json.loads(subprocess.check_output(
                [str(CLI), "call", "list_media", "--project", str(inp), "--args", "{}"],
                cwd=ROOT, text=True, encoding="utf-8", stderr=subprocess.DEVNULL)).get("media", []):
            media_defs_raw[m["name"]] = {
                "class": m.get("type", ""),
                "args": {k: v for k, v in (m.get("args") or {}).items()},
            }
    except Exception:
        media_defs_raw = media_defs

    payload = {
        "case": case["id"],
        "engine": "moworkshop-rust",
        "statements": statements,
        "media": media_defs,
        "media_defs": media_defs,
        "media_defs_raw": media_defs_raw,
        "media_semantics": media_semantics,
        "config": {"width": tl.get("width"), "height": tl.get("height"), "fps": tl.get("fps")},
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Ours oracle:", out_path, len(statements), "条语句")


if __name__ == "__main__":
    main()
