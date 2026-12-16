#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""批量关键帧像素差分：25 用例全部出图 + Pillow 比对，阈值 0.5%。

做法：Echo 端用例原始 media 文本 → Echo pygame 渲染；我方端 oracle 的
media_defs 反向生成文本 → 同一个 Echo pygame 渲染。渲染器相同，差异只来自
两端编译出的媒体参数，因此浮点取整/几何漂移会被像素差抓住，而字体抗锯齿
等跨引擎噪音不介入。

输出：
  tools/parity/golden/<id>.echo.png / <id>.ours.png  关键帧
  tools/parity/golden/pixel_summary.json             汇总
  tools/parity/golden/<id>.diff.png                  仅超差时生成的差异可视化
"""
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARITY = Path(__file__).resolve().parent
sys.path.insert(0, str(PARITY))
import keyframe  # noqa: E402

CASES = sorted((PARITY / "cases").glob("*.json"))
GOLDEN = PARITY / "golden"
THRESHOLD = 0.005


def main():
    GOLDEN.mkdir(exist_ok=True)
    summary = []
    failed = 0
    for case in CASES:
        data = json.loads(case.read_text(encoding="utf-8"))
        cid = data["id"]
        ours_json = GOLDEN / (cid + ".ours.json")
        if not ours_json.is_file():
            print(f"== {cid} SKIP（缺 ours oracle 输出）")
            summary.append({"case": cid, "ok": False, "reason": "missing_ours_oracle"})
            failed += 1
            continue
        echo_png = GOLDEN / (cid + ".echo.png")
        ours_png = GOLDEN / (cid + ".ours.png")
        print("==", cid)
        drawn_e = keyframe.render(data.get("media", ""), echo_png)
        ours_data = json.loads(ours_json.read_text(encoding="utf-8"))
        # 用保留 $ 对象引用的 raw 定义反向出图；旧 golden 没这个字段时回退。
        raw_defs = ours_data.get("media_defs_raw") or ours_data["media_defs"]
        drawn_o = keyframe.render(keyframe.media_text_from_oracle(raw_defs), ours_png)
        from PIL import Image, ImageChops
        with Image.open(echo_png) as ia, Image.open(ours_png) as ib:
            a, b = ia.convert("RGBA"), ib.convert("RGBA")
        if a.size != b.size:
            ratio, diff_px = 1.0, -1
        else:
            diff = ImageChops.difference(a, b)
            mask = diff.convert("RGB").point(lambda p: 255 if p > 8 else 0).convert("L")
            diff_px = mask.histogram()[255]
            ratio = diff_px / (a.size[0] * a.size[1])
        ok = ratio <= THRESHOLD and drawn_e == drawn_o
        entry = {"case": cid, "ok": ok, "ratio": ratio, "diff_pixels": diff_px,
                 "threshold": THRESHOLD, "drawn_echo": drawn_e, "drawn_ours": drawn_o}
        summary.append(entry)
        if not ok:
            failed += 1
            # 差异可视化：放大差异区域便于人工看
            diff.save(GOLDEN / (cid + ".diff.png"))
            print(f"   PIXELDIFF FAIL ratio={ratio:.6f} drawn {drawn_e}/{drawn_o}")
        else:
            print(f"   PIXELDIFF OK ratio={ratio:.6f}")
    report = GOLDEN / "pixel_summary.json"
    report.write_text(json.dumps({
        "scenario": "echo-pygame-renderer / both-compiled-params",
        "threshold": THRESHOLD,
        "total": len(summary),
        "failed": failed,
        "cases": summary,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\n关键帧像素差分：{len(summary)} 例，失败 {failed} 例，报告 {report}")
    # 清理探针临时目录（不留缓存）
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
