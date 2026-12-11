#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""回声工坊 Python 原版 → 规范化 JSON 黄金基准。

用途：为「迁移为 Rust」提供 parity（一致性）验收基准。
原版 Python 的 ScriptParser/Medias/Boardcast 视为 ground truth；
Rust 侧的解析/导出/广播结果必须与这里逐字段一致。

用法：
  py -3 tools/parity/golden.py --project "E:/网页小工具/摸工坊/projects/无限开拓地带-·-第三集" \
      --out tools/parity/golden.json
"""
import argparse
import io
import json
import os
import sys
import types

ORIG_CWD = os.getcwd()  # chdir 前记住调用者目录，避免相对 --out 落到源码目录里
SRC = r"E:/网页小工具/摸工坊/回声工坊源码参考"
sys.path.insert(0, SRC)
# Medias.py 在 import 期按相对路径读 ./assets/xml_templates/*.xml，
# 必须把工作目录切到源码根，否则 GroundTruth 无法加载。
os.chdir(SRC)

# nls 仅被 TTSengines 使用，这里做一个无害 stub，保证纯逻辑模块可导入
if "nls" not in sys.modules:
    _nls = types.ModuleType("nls")
    class _Stub:
        def __init__(self, *a, **k):
            pass
        def __getattr__(self, name):
            return lambda *a, **k: None
    _nls.NlsSpeechSynthesizer = _Stub
    sys.modules["nls"] = _nls


def normalize(v):
    """把 numpy/pandas/嵌套结构转成可 JSON 序列化的纯 Python 值。"""
    import numpy as np
    import pandas as pd
    if isinstance(v, dict):
        return {str(k): normalize(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [normalize(x) for x in v]
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.floating,)):
        return round(float(v), 6)
    if isinstance(v, np.ndarray):
        return normalize(v.tolist())
    if isinstance(v, pd.DataFrame):
        return {"columns": [str(c) for c in v.columns], "rows": normalize(v.values.tolist())}
    if isinstance(v, pd.Series):
        return normalize(v.tolist())
    if isinstance(v, (str, int, float, bool)) or v is None:
        return v
    return str(v)


def read(path, default=""):
    if os.path.isfile(path):
        with io.open(path, encoding="utf-8-sig", errors="replace") as f:
            return f.read()
    return default


def normalize_for_ground_truth(text):
    """把摸工坊导出格式规范化为原版可接受格式，并记录每类差异次数。

    差异 1：`Type(type='Type',...)` 冗余参数——原版类型由类名决定，不接受。
    差异 2：引用写成 `$名字`——原版存裸名，`$` 由解析器内部加；导出侧会去掉 `$`。
    """
    import re as _re
    delta = {}
    out = text

    n_type = len(_re.findall(r"type='([A-Za-z]+)'", text))
    if n_type:
        out = _re.sub(r"type='([A-Za-z]+)'\s*,\s*", "", out)
        out = _re.sub(r",\s*type='([A-Za-z]+)'", "", out)
        out = _re.sub(r"\(\s*type='([A-Za-z]+)'\s*\)", "()", out)
    delta["redundant_type_params"] = n_type

    # 只处理「= 或 , 之后紧跟 $名字」这种直接引用，避免误伤字符串里的 $
    n_ref = len(_re.findall(r"([=,])\s*\$([A-Za-z_0-9\u4e00-\u9fff]+)", out))
    if n_ref:
        out = _re.sub(r"([=,])\s*\$([A-Za-z_0-9\u4e00-\u9fff]+)", r"\1\2", out)
    delta["dollar_prefixed_refs"] = n_ref

    # 差异 3：Pos/FreePos 在原版走「位置参数」特殊分支（instance_parser 首段），
    # 必须写 FreePos(988,121)，不接受 FreePos(pos=(988,121))。
    n_pos = len(_re.findall(r"\b(Pos|FreePos)\(pos=\(([-\d.]+),([-\d.]+)\)\)", out))
    if n_pos:
        out = _re.sub(r"\b(Pos|FreePos)\(pos=\(([-\d.]+),([-\d.]+)\)\)", r"\1(\2,\3)", out)
    delta["pos_positional_args"] = n_pos
    return out, delta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True, help="含 media.txt / characters.tsv / script.rgl 的工程目录")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    # chdir 已发生，相对路径必须按调用者目录还原
    if not os.path.isabs(args.out):
        args.out = os.path.join(ORIG_CWD, args.out)
    if not os.path.isabs(args.project):
        args.project = os.path.join(ORIG_CWD, args.project)

    from core.ScriptParser import MediaDef, CharTable, RplGenLog
    from core.Boardcast import BoardcastHandler

    d = args.project
    media_txt = read(os.path.join(d, "media.txt"))
    chars_tsv = read(os.path.join(d, "characters.tsv"))
    script_rgl = read(os.path.join(d, "script.rgl"))

    out = {"input": {"project": d,
                     "media_bytes": len(media_txt.encode("utf-8")),
                     "rgl_bytes": len(script_rgl.encode("utf-8")),
                     "chars_bytes": len(chars_tsv.encode("utf-8"))}}

    # ---------- MediaDef ----------
    media_norm, delta = normalize_for_ground_truth(media_txt)
    out["media_format_delta"] = {
        "detail": delta,
        "note": "摸工坊导出格式与原版的差异；已规范化后再做 parity。",
    }
    try:
        md = MediaDef(string_input=media_norm)
        mstruct = md.parser(media_norm)
        mexport = md.export()
        # round-trip：导出的文本再解析，结构应等价
        md2 = MediaDef(string_input=mexport)
        mstruct2 = md2.parser(mexport)
        out["media"] = {
            "ok": True,
            "count": len(mstruct),
            "struct": normalize(mstruct),
            "export": mexport,
            "roundtrip_equal": normalize(mstruct) == normalize(mstruct2),
            "pos_coord": normalize(md.get_pos_coord()),
            "moveable": normalize(md.get_moveable()),
        }
    except Exception as e:
        out["media"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}

    # ---------- CharTable ----------
    try:
        # 原版要求 DataFrame / 文件路径，不能传 TSV 字符串
        ct = CharTable(file_input=os.path.join(d, "characters.tsv"))
    except Exception as e:
        ct = None
        out["chars"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}
    if ct is not None:
        try:
            cstruct = ct.parser(ct.execute())
            out["chars"] = {
                "ok": True,
                "count": len(cstruct),
                "struct": normalize(cstruct),
                "names": normalize(ct.get_names()),
                "customize": normalize(ct.get_customize()),
            }
        except Exception as e:
            out["chars"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}

    # ---------- RplGenLog ----------
    try:
        rl = RplGenLog(string_input=script_rgl)
        rstruct = rl.parser(script_rgl)
        rexport = rl.export()
        rl2 = RplGenLog(string_input=rexport)
        rstruct2 = rl2.parser(rexport)
        out["rgl"] = {
            "ok": True,
            "count": len(rstruct),
            "struct": normalize(rstruct),
            "export": rexport,
            "roundtrip_equal": normalize(rstruct) == normalize(rstruct2),
            "asterisk": normalize(rl.asterisk_counter()) if hasattr(rl, "asterisk_counter") else None,
        }
    except Exception as e:
        out["rgl"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}

    # ---------- Boardcast（更名广播）----------
    # 原来的用例只挑第一个 Animation，结果命不中任何引用（计数全 0），等于没测。
    # 现在按「每个类型挑一个素材」构造多组用例，并记录 Python 端改名后导出的三段文本，
    # 供 Rust /api/rename 逐字节对拍。
    try:
        if out.get("media", {}).get("ok") and out.get("rgl", {}).get("ok") and out.get("chars", {}).get("ok"):
            m_probe = MediaDef(string_input=media_norm)
            picked, seen = [], set()
            for name, v in m_probe.struct.items():
                ty = v.get("type")
                if not ty or ty == "comment" or ty in seen:
                    continue
                seen.add(ty)
                picked.append((ty, name))
        else:
            picked = []
        cases = []
        for ty, name in picked[:8]:
            try:
                m_case = MediaDef(string_input=media_norm)
                c_case = CharTable(file_input=os.path.join(d, "characters.tsv"))
                r_case = RplGenLog(string_input=script_rgl)
                bh = BoardcastHandler(m_case, c_case, {"script": r_case})
                # 原版调用方（素材列表重命名）先改定义名，再广播引用
                m_case.rename(name, name + "__P")
                cnt = bh.rename_media(ty, name, name + "__P")
                cases.append({
                    "type": ty, "from": name, "to": name + "__P",
                    "count": normalize(cnt),
                    "media": m_case.export(),
                    "chars": c_case.export().to_csv(sep="	", index=False),
                    "log": r_case.export(),
                })
            except Exception as e:
                cases.append({"type": ty, "from": name, "error": f"{type(e).__name__}: {e}"})
        out["broadcast"] = {"ok": bool(cases), "cases": cases}
    except Exception as e:
        out["broadcast"] = {"ok": False, "error": f"{type(e).__name__}: {e}"}

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with io.open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

    # 控制台摘要
    def brief(k):
        v = out.get(k, {})
        if not v.get("ok"):
            return f"{k}=FAIL({v.get('error','')[:60]})"
        return f"{k}=ok(count={v.get('count')})"
    print(" ".join([brief("media"), brief("chars"), brief("rgl"), brief("broadcast")]))
    print("out:", args.out)


if __name__ == "__main__":
    main()
