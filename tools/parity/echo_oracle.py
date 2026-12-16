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
        # 实例语义快照：把 Echo 自身实例化的语义归一化成与摸工坊
        # klayout::media_semantics_snapshot 同构，供 parity_diff 直接 diff。
        def as_pair(v):
            if isinstance(v, (list, tuple)) and len(v) >= 2:
                return [float(v[0]), float(v[1])]
            if isinstance(v, dict):
                # Echo Pos 对象 plain 后是 {x, y}
                if "x" in v and "y" in v:
                    return [float(v["x"]), float(v["y"])]
            if isinstance(v, str):
                import re as _re
                nums = _re.findall(r"-?\d+(?:\.\d+)?", v)
                if len(nums) >= 2:
                    return [float(nums[0]), float(nums[1])]
            return None

        media_semantics = {}
        for name, info in media.items():
            gp = info.get("get_pos", {}) or {}
            # 我方内核快照导出 green.g0（绿点右下角）；blue.b0/b1 是主/头文本锚点，
            # 完整保存在 media 字段供审计，语义快照层只比 green 保持同构。
            green = gp.get("green", {}) if isinstance(gp, dict) else {}
            blue = gp.get("blue", {}) if isinstance(gp, dict) else {}
            # 色键/空图 Bubble 的 obj.pos 是 None，但 get_pos.g0.pos 是真实实例化位置；
            # 与摸工坊内核快照统一取 g0.pos 作为 pos 锚点。
            g0 = green.get("g0", {}) if isinstance(green, dict) else {}
            pos_pair = as_pair(g0.get("pos")) or as_pair(info.get("pos"))
            cls = info.get("class")
            # 与摸工坊内核一致：非几何类只记 class（其 size/scale 是类特有语义）。
            geom_classes = {"Bubble", "Balloon", "DynamicBubble", "ChatWindow", "Background", "Animation", "Sprite"}
            if cls not in geom_classes:
                media_semantics[name] = {"class": cls}
                continue
            # filepath 两端表示不同（Echo 绝对路径 / 我方相对），其语义已由 media_defs
            # 层逐参数验证，语义快照层不重复比对。
            s = {
                "class": cls,
                "scale": info.get("scale"),
                "pos": pos_pair,
                "size": info.get("size"),
                "origin_size": info.get("origin_size"),
                "get_pos": ({"green": green} if green else {}) | ({"blue": blue} if blue else {}),
            }
            # 内核对 Bubble/DynamicBubble 导出 line_distance / mt_pos / ht_pos（默认值 0/1.5）。
            # Echo 的这三个字段是标量或 (x,y) 元组；Balloon 的 ht_pos 是列表，已因 cls 不在集合中被跳过。
            if cls in ("Bubble", "DynamicBubble"):
                for key in ("line_distance", "mt_pos", "ht_pos"):
                    if key in info:
                        s[key] = info[key]
            media_semantics[name] = s
        payload = {
            "case": case["id"],
            "engine": "echo-studio-source",
            "statements": statements,
            "media": media,
            "media_defs": media_defs,
            "media_semantics": media_semantics,
            "config": {"width": config.Width, "height": config.Height, "fps": config.frame_rate},
        }
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")
        print("Echo oracle:", out_path, len(statements), "条语句", len(media), "个媒体")
    finally:
        os.chdir(old)


if __name__ == "__main__":
    main()
