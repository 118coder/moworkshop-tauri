#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""回声工坊 Sprite 时序语义验收（P2c 眨眼 + 双角色嘴型沉默）。

眨眼 — Echo 源码 core/Sprite.py:85-105：
  eye_loop = [1..eyeLen-1] + [eyeLen-2..1]
  gap = int(normal(blink_mean*fps, blink_std*fps))，最小 = eye_loop 长度
我方 stage.js spriteBlinkTick 语义等价（Box-Muller 正态 + seeded 确定性随机）。

嘴型 — Echo 源码 core/Sprite.py:54（`audio is None` → 口型常驻帧 0）
  与 core/ScriptParser.py:1706（仅 char_set 首个角色、且有星标语音才由 audio 驱动口型）：
  没有 voiceAsset 的精灵立绘（含同屏次要角色）绝不能循环张嘴。
我方 stage.js spriteMouthTick 语义等价，并由 drawSprite 用 sp.primary 双重约束。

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
        page.wait_for_function("() => window.MW && MW.Stage && MW.Stage.blinkTick && MW.Stage.mouthTick", timeout=25000)
        result = page.evaluate("""() => {
          const t = (f) => MW.Stage.blinkTick(4, 3.5, 1.2, 30, f, 'kp');
          const vals = [];
          for (let f = 0; f < 600; f++) { const v = t(f); if (v) vals.push(v); }
          // 嘴型：无 voiceAsset 的角色（同屏次要角色 / 无语音行）必须恒帧 0。
          const silentFrames = [];
          for (let f = 0; f < 240; f++) {
            silentFrames.push(MW.Stage.mouthTick(5, { voiceAsset: '' }, 30, f));
            silentFrames.push(MW.Stage.mouthTick(5, {}, 30, f));           // meta 缺字段
            silentFrames.push(MW.Stage.mouthTick(9, { voiceAsset: '' }, 30, f + 137));
          }
          return {
            max: Math.max(...vals), min: Math.min(...vals),
            uniq: [...new Set(vals)].sort((a,b)=>a-b),
            blinkFrames: vals.length,
            stable: t(100) === t(100),
            noBlinkWhenSingle: MW.Stage.blinkTick(1, 3.5, 1.2, 30, 50, 'kp') === 0,
            silentMouthAllZero: silentFrames.every(v => v === 0),
            silentMouthUniq: [...new Set(silentFrames)].sort((a,b)=>a-b),
            mouthSingleFrameZero: MW.Stage.mouthTick(1, { voiceAsset: '' }, 30, 50) === 0,
          };
        }""")
        browser.close()
    print("Sprite 时序语义:", json.dumps(result, ensure_ascii=False))
    assert result["uniq"] == [1, 2, 3], f"eyeLen=4 的眨眼帧应落在 eye_loop=[1,2,3,2,1] 内: {result}"
    assert result["blinkFrames"] > 0, f"600 帧内应发生眨眼: {result}"
    assert result["stable"], "同一帧的眨眼值必须确定性稳定"
    assert result["noBlinkWhenSingle"], "eyeLen<=1 时不应眨眼"
    # 核心回归：无语音/次要角色的口型必须恒帧 0，不能像修复前那样 Math.floor(relF) % mouthLen 循环张嘴。
    assert result["silentMouthAllZero"], (
        "无 voiceAsset 的精灵立绘口型必须恒帧 0（闭嘴沉默），"
        f"否则同屏第二个角色会跟着说话: {result['silentMouthUniq']}")
    assert result["mouthSingleFrameZero"], "mouthLen<=1 时口型应为 0"
    print("[OK] Sprite 眨眼时序与 Echo 语义等价")
    print("[OK] 双角色嘴型沉默语义与 Echo 等价（仅首个说话角色动嘴）")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print("[FAIL]", exc)
        raise SystemExit(1)
