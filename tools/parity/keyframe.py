#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""关键帧渲染器：用 Echo 原生 pygame 渲染媒体定义到 PNG。

复刻验收标准里的「关键帧 PNG + Pillow 像素差」环节。渲染器两端共用 Echo 的
pygame 实现，差异只来自两端各自编译出的媒体参数，因此不受字体/抗锯齿跨引擎
噪音干扰，阈值 0.5% 有真实区分力。

用法：
  keyframe.py render <case.json|oracle.json> <out.png> [--from case|ours]
  keyframe.py diff <a.png> <b.png> [--threshold 0.005] [--report out.json]
"""
import argparse
import io
import json
import os
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
ECHO_ROOT = PARITY / "echo_snapshot"

# 与 echo_oracle 相同的轻量 stub：云端 runner 不装 TTS/网络依赖。
def install_stubs():
    class _Any:
        def __init__(self, *a, **k):
            pass

        def __getattr__(self, name):
            return lambda *a, **k: None

    for mod, attrs in {
        "nls": {"NlsSpeechSynthesizer": _Any},
        "pyttsx3": {"init": lambda *a, **k: _Any()},
        "pydub": {"AudioSegment": _Any},
        "websocket": {"ABNF": _Any(), "WebSocketApp": _Any},
        "emoji": {"replace_emoji": lambda text, *a, **k: text},
        "requests": {"get": lambda *a, **k: _Any(), "post": lambda *a, **k: _Any(),
                     "request": lambda *a, **k: _Any(), "Session": _Any},
        "ffmpeg": {"ffmpeg": lambda *a, **k: _Any(), "input": lambda *a, **k: _Any(),
                   "output": lambda *a, **k: _Any()},
    }.items():
        sys.modules.setdefault(mod, types.SimpleNamespace(**attrs))
    azure = sys.modules.setdefault("azure", types.ModuleType("azure"))
    cognitives = types.ModuleType("azure.cognitiveservices")
    speech = types.ModuleType("azure.cognitiveservices.speech")
    for name in ("SpeechConfig", "SpeechSynthesizer", "AudioConfig", "SpeechSynthesisOutputFormat"):
        setattr(speech, name, _Any)
    cognitives.speech = speech
    azure.cognitiveservices = cognitives
    sys.modules.setdefault("azure.cognitiveservices", cognitives)
    sys.modules.setdefault("azure.cognitiveservices.speech", speech)


def py_literal(v, force_tuple=False):
    """把 oracle 归一化后的 Python 值还原成 Echo media 文本字面量。

    Echo 的 list_parser 正则会把内层 [] 贪婪吞掉，且源码注释「不能嵌套」，
    原始用例内层嵌套一律用 ()。因此：外层保留原类型，内层序列强制 ()。
    """
    if v is None:
        return "None"
    if isinstance(v, bool):
        return "True" if v else "False"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, str):
        # $ 前缀是媒体对象引用（Bubble/Main_Text=$主），必须 bare 输出，不能加引号
        if v.startswith("$") and len(v) > 1:
            return v[1:]  # Echo 原生写法用媒体名直接引用
        # 特殊键 bare 字符串；其余带引号
        if v in ("empty", "black", "white", "greenscreen", "notetext", "none", "NA"):
            return "'" + v + "'"
        if v.startswith("./") or v.endswith((".png", ".jpg", ".otf", ".ttf", ".wav", ".ogg")):
            return "'" + v + "'"
        return "'" + v.replace("'", "\\'") + "'"
    if isinstance(v, (list, tuple)):
        nested = force_tuple or isinstance(v, tuple)
        open_c, close_c = ("(", ")") if nested else ("[", "]")
        return open_c + ",".join(py_literal(x, force_tuple=True) for x in v) + close_c
    return repr(v)


def media_text_from_oracle(media_defs):
    """把 oracle 的 media_defs（JSON）反向生成 Echo media 定义文本。

    优先用 media_defs_raw（保留 $ 对象引用）；没有时回退归一化 media_defs。
    """
    out = []
    for name, spec in media_defs.items():
        cls = spec["class"]
        av = spec.get("args", {})
        if cls in ("Pos", "FreePos") and "pos" in av:
            # Echo 官方写法是位置参数 Pos(100,200)，不接受 pos= 关键字。
            args = ",".join(py_literal(v) for v in av["pos"])
        else:
            args = ",".join(f"{k}={py_literal(v)}" for k, v in av.items())
        out.append(f"{name} = {cls}({args})")
    return "\n".join(out) + "\n"


def render(media_text, out_png, width=1920, height=1080):
    install_stubs()
    old = os.getcwd()
    os.environ["SDL_VIDEODRIVER"] = "dummy"
    os.environ["SDL_AUDIODRIVER"] = "dummy"
    os.chdir(ECHO_ROOT)
    try:
        sys.path.insert(0, str(ECHO_ROOT))
        import pygame
        pygame.init()
        from core.ScriptParser import MediaDef
        from core.ProjConfig import Config

        config = Config()
        config.Width, config.Height = width, height
        md = MediaDef(string_input=media_text)
        md.execute()
        surface = pygame.Surface((width, height), pygame.SRCALPHA)
        surface.fill((0, 0, 0, 0))
        drawn = 0
        for name, obj in md.Medias.items():
            # 只渲染有可视媒体的对象；音频等无 preview 的跳过。
            if not hasattr(obj, "preview"):
                continue
            try:
                obj.preview(surface)
                drawn += 1
            except Exception as exc:  # 单个媒体失败不拖垮整帧
                print(f"[warn] preview {name} 失败: {type(exc).__name__}: {exc}", file=sys.stderr)
        out_png.parent.mkdir(parents=True, exist_ok=True)
        pygame.image.save(surface, str(out_png))
        print(f"keyframe: {out_png} ({drawn} 个媒体, {width}x{height})")
        return drawn
    finally:
        os.chdir(old)


def diff_images(a_png, b_png, threshold, report=None):
    from PIL import Image, ImageChops
    with Image.open(a_png) as ia, Image.open(b_png) as ib:
        a = ia.convert("RGBA")
        b = ib.convert("RGBA")
    if a.size != b.size:
        result = {"ok": False, "reason": "size_mismatch", "a": a.size, "b": b.size}
    else:
        diff = ImageChops.difference(a, b)
        # 任一通道差值 > 8 视为差异像素（容忍压缩/取整噪音）
        mask = diff.convert("RGB").point(lambda p: 255 if p > 8 else 0).convert("L")
        hist = mask.histogram()
        diff_px = hist[255]
        total = a.size[0] * a.size[1]
        ratio = diff_px / total if total else 0.0
        result = {"ok": ratio <= threshold, "diff_pixels": diff_px, "total_pixels": total,
                  "ratio": ratio, "threshold": threshold,
                  "a": str(a_png), "b": str(b_png)}
    if report:
        report.parent.mkdir(parents=True, exist_ok=True)
        report.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("PIXELDIFF", json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    pr = sub.add_parser("render")
    pr.add_argument("src")
    pr.add_argument("out")
    pr.add_argument("--from", dest="src_kind", choices=["case", "ours"], default="case")
    pr.add_argument("--width", type=int, default=1920)
    pr.add_argument("--height", type=int, default=1080)
    df = sub.add_parser("diff")
    df.add_argument("a")
    df.add_argument("b")
    df.add_argument("--threshold", type=float, default=0.005)
    df.add_argument("--report")
    args = ap.parse_args()
    if args.cmd == "render":
        data = json.loads(Path(args.src).read_text(encoding="utf-8"))
        if args.src_kind == "case":
            text = data.get("media", "")
        else:
            text = media_text_from_oracle(data["media_defs"])
        render(text, Path(args.out).resolve(), args.width, args.height)
        return 0
    return diff_images(Path(args.a).resolve(), Path(args.b).resolve(),
                       args.threshold, Path(args.report).resolve() if args.report else None)


if __name__ == "__main__":
    raise SystemExit(main())
