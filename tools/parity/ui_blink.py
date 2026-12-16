#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""回声工坊 Sprite 眨眼时序语义验收（P2c 结构化断言）。

Echo 源码 core/Sprite.py:85-105：
  eye_loop = [1..eyeLen-1] + [eyeLen-2..1]
  gap = int(normal(blink_mean*fps, blink_std*fps))，最小 = eye_loop 长度
我方 stage.js spriteBlinkTick 语义等价（Box-Muller 正态 + seeded 确定性随机）。

用法：python tools/parity/ui_blink.py --base http://127.0.0.1:PORT
"""
import argparse
import json
import sys

from playwright.sync_api import sync_playwright


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8787")
    args = ap.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        page = browser.new_context().new_page()
        page.goto(args.base, wait_until="networkidle")
        page.wait_for_function("() => window.MW && MW.Stage && MW.Stage.blinkTick", timeout=25000)
        result = page.evaluate("""() => {
          const t = (f) => MW.Stage.blinkTick(4, 3.5, 1.2, 30, f, 'kp');
          const vals = [];
          for (let f = 0; f < 600; f++) { const v = t(f); if (v) vals.push(v); }
          return {
            max: Math.max(...vals), min: Math.min(...vals),
            uniq: [...new Set(vals)].sort((a,b)=>a-b),
            blinkFrames: vals.length,
            stable: t(100) === t(100),
            noBlinkWhenSingle: MW.Stage.blinkTick(1, 3.5, 1.2, 30, 50, 'kp') === 0,
          };
        }""")
        browser.close()
    print("Sprite 眨眼语义:", json.dumps(result, ensure_ascii=False))
    assert result["uniq"] == [1, 2, 3], f"eyeLen=4 的眨眼帧应落在 eye_loop=[1,2,3,2,1] 内: {result}"
    assert result["blinkFrames"] > 0, f"600 帧内应发生眨眼: {result}"
    assert result["stable"], "同一帧的眨眼值必须确定性稳定"
    assert result["noBlinkWhenSingle"], "eyeLen<=1 时不应眨眼"
    print("[OK] Sprite 眨眼时序与 Echo 语义等价")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print("[FAIL]", exc)
        raise SystemExit(1)
