#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""语义契约门禁 · 防止「内核已修、前端又各自解释」导致反复回退。

把历次截图反馈固化为静态断言：内核真值字段存在 + 前端所有消费点都走
统一入口/遵守真值。任何一处被改回「写死/各自解析」，这里立即判红。

用法：python tools/contract_review.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / "frontend" / "js"
RS = ROOT / "crates" / "kernel" / "src"

passed = 0
failed = 0


def ok(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"[PASS] {name}")
    else:
        failed += 1
        print(f"[FAIL] {name}" + (f" · {detail}" if detail else ""))


def read(p):
    return p.read_text(encoding="utf-8", errors="replace")


core = read(JS / "core.js")
stage = read(JS / "stage.js")
frame = read(JS / "frame-layout.js")
echo = read(JS / "echo-normal.js")
char = read(JS / "char-stage.js")
model = read(RS / "model.rs")
layout = read(RS / "layout.rs")
timeline = read(RS / "timeline.rs")

# ---- 契约 1：字体 fontfile 内核真值 → 前端统一消费 ----
ok("内核 BubbleState 带 font 字段（主文本自定义字体）",
   re.search(r"pub struct BubbleState\b[\s\S]*?pub font:\s*String", model) is not None)
ok("内核 bubble_geom 从 fontfile/font_file 取字体",
   re.search(r'fontfile[^;]*font_file', layout) is not None)
ok("舞台绘制用 fontfile 字体栈", "customFontFamily(b.font)" in stage)
ok("检查器 Text 预览用工程字体（非写死 --font-ui）",
   "MW.Stage?.fontFamily?" in echo and "cv-demo-text" in echo)
ok("检查器字体字段优先级对齐内核（fontfile→font_file）",
   "a.fontfile || a.font_file" in echo)

# ---- 契约 2：Sprite 分层 body/eye/mouth 内核真值 → 前端单一规则源 ----
ok("内核 SpriteAnimMeta 带 eye/mouth",
   re.search(r"pub struct SpriteAnimMeta\b[\s\S]*?pub eye:\s*String[\s\S]*?pub mouth:\s*String", model) is not None)
ok("内核 sprite_anim_meta 过滤 None（eye/mouth）",
   layout.count('*s != "None"') >= 2)
ok("前端存在唯一分层规则源 MW.spriteFaceSpec", "MW.spriteFaceSpec =" in core)
ok("角色表情页走统一分层规则（不再各自 usable 判定）",
   "MW.spriteFaceSpec(def?.args" in char and "const usable=" not in char)
ok("媒体检查器立绘叠层走统一规则", "MW.spriteFaceSpec(a)" in echo)

# ---- 契约 3：说话角色才有语音（次要角色不张嘴）----
ok("内核断言：次要角色 voice_asset 为空",
   "次要角色绝不能带语音" in timeline)

# ---- 契约 4：常驻对象坐标由脚本固定，不参与自动避让 ----
bubbles_fn = frame[frame.index("function bubbles("):frame.index("window.MW.FrameLayout")]
ok("常驻气泡不参与 place()", re.search(r"if\s*\([^)]*!b\.persistent[^)]*\)\s*place\(", bubbles_fn) is not None)
ok("常驻气泡不做贴顶让位（不改 x）", "b.x = x; break" not in bubbles_fn)
ok("常驻立绘不参与二次分离",
   "separate(items.filter((s)=>!s.persistent))" in frame)

# ---- 契约 5：字体素材相对路径走本地素材通道 ----
ok("assetURL 识别字体扩展名（相对路径不误拼 png）",
   re.search(r"otf\|ttf\|woff2\?", core) is not None)

print(f"\n{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
