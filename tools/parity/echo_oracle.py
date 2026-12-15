#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""回声工坊 oracle（parser 级）：用 Echo 自身解析用例，导出结构化基准。

用法：python tools/parity/echo_oracle.py tools/parity/cases/parser_basic.json out.json
"""
import json
import os
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
sys.path.insert(0, str(PARITY))
from media_schema import parse_media_defs  # noqa: E402

ECHO_ROOT = PARITY / "echo_snapshot"


def plain(v):
    if hasattr(v, "tolist"):
        try:
            return v.tolist()
        except Exception:
            pass
    if isinstance(v, dict):
        return {str(k): plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [plain(x) for x in v]
    return v


def main():
    case_path = Path(sys.argv[1]).resolve()
    out_path = Path(sys.argv[2]).resolve()
    case = json.loads(case_path.read_text(encoding="utf-8"))
    old = os.getcwd()
    os.environ["SDL_VIDEODRIVER"] = "dummy"
    os.environ["SDL_AUDIODRIVER"] = "dummy"
    os.chdir(ECHO_ROOT)
    try:
        # 云端 runner 只需 parser 级语义；TTS/音频依赖用最小 stub 顶替，避免拉大安装包。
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
        sys.path.insert(0, str(ECHO_ROOT))
        import pandas as pd
        from core.ScriptParser import RplGenLog, MediaDef, CharTable
        from core.ProjConfig import Config

        rgl = RplGenLog(string_input=case["rgl"])
        md = MediaDef(string_input=case.get("media", ""))
        md.execute()
        rows = []
        for c in case.get("chars", []):
            rows.append({
                "Name": c["Name"], "Subtype": c.get("Subtype", "default"),
                "Animation": c.get("Animation", "NA"), "Bubble": c.get("Bubble", "NA"),
                "Voice": c.get("Voice", "NA"), "SpeechRate": c.get("SpeechRate", 0),
                "PitchRate": c.get("PitchRate", 0),
            })
        table = pd.DataFrame(rows)
        table.index = table["Name"] + "." + table["Subtype"]
        chart = CharTable(table_input=table)
        config = Config()

        statements = []
        for k in sorted(rgl.struct, key=lambda x: int(x)):
            st = rgl.struct[k]
            statements.append({"index": int(k), "type": st.get("type", "")})

        media = {}
        for name, obj in md.Medias.items():
            info = {"class": type(obj).__name__}
            for key in ("filepath", "scale", "size", "origin_size", "pos", "mt_pos", "ht_pos",
                        "line_distance", "line_num_est", "align", "vertical_align", "head_align"):
                if hasattr(obj, key):
                    info[key] = plain(getattr(obj, key))
            try:
                info["get_pos"] = plain(obj.get_pos())
            except Exception:
                pass
            media[name] = info

        # 构造参数原值：用共享解析器从用例 media 文本取，和我方 list_media 同构。
        media_defs = parse_media_defs(case.get("media", ""))
        payload = {
            "case": case["id"],
            "engine": "echo-studio-source",
            "statements": statements,
            "media": media,
            "media_defs": media_defs,
            "config": {"width": config.Width, "height": config.Height, "fps": config.frame_rate},
        }
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
        print("Echo oracle:", out_path, len(statements), "条语句", len(media), "个媒体")
    finally:
        os.chdir(old)


if __name__ == "__main__":
    main()
