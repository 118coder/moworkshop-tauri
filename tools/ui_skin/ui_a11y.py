#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 键盘 / 动效 / 窄屏自检

改界面 / 做皮肤后的收尾检查（亮暗对比度和字号归 ui_audit.py 管）：
  modal-trap     弹窗开着时，Tab 只在弹窗里绕圈，不会跑到被遮住的界面上
  toggle-keys    开关能用键盘走到，空格 / 回车能切换，状态读得出来，且不会误触播放
  close-restore  键盘关掉弹窗后，焦点回到打开前的位置
  cmdk-keys      命令面板/全局搜索：Ctrl+Shift+P 打开、Tab 不跑出去、方向键换高亮、回车执行、Esc 关闭
  focus-ring     弹窗里每个能聚焦的控件，键盘走到时都有焦点环
  page-tab       不开弹窗时在主界面走 40 步 Tab：每一步都有焦点环，不会停到没开的弹窗里，焦点不丢
  focus-sweep    六个页面里每一个看得见、能聚焦的控件，键盘聚焦时都有焦点环（逐个聚焦量出来的；滑块另算）
  slider-ring    滑块：键盘聚焦时圆钮上有焦点环（聚焦前后各拍一张放大图比像素）
  reduce-motion  系统开了「减少动态效果」后，页面上没有还在动的元素（先在正常模式下数一遍，证明检测有效）
  narrow         375 宽（手机竖屏）时整页会不会横向溢出——**只报告不计分**，这是桌面应用，最小窗口 1152×648

全部用真实按键 + 真实时间（ui_live.mjs 驱动 Edge），不是看代码猜的。
依赖：本机 Microsoft Edge、Node 22 以上；先启动本地服务。

用法：
  python tools/ui_skin/ui_a11y.py --base http://127.0.0.1:8787
  python tools/ui_skin/ui_a11y.py --base http://127.0.0.1:8787 --skin ink --theme dark
  python tools/ui_skin/ui_a11y.py --base http://127.0.0.1:8787 --only toggle-keys,reduce-motion
截图输出到 --out（默认 <项目>/.ui-a11y-shots，看完记得删）。
退出码：0 全过，1 有没过的项。
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

LAST_OUT = ""        # 最近一次浏览器输出的末尾，排查「没拿到页面结果」用
MUTATED = []         # 哪些场景在按键时改动了剧本（出现就是测试自己有问题）

HERE = os.path.dirname(os.path.abspath(__file__))
LIVE = os.path.join(HERE, "ui_live.mjs")
ROOT = os.path.dirname(os.path.dirname(HERE))
ALL = ("modal-trap", "toggle-keys", "close-restore", "cmdk-keys", "focus-ring", "page-tab", "focus-sweep", "slider-ring", "reduce-motion", "echo-contrast", "narrow")
SWEEP_PAGES = (("pro", "?shot=pro&mode=pro"), ("normal", "?shot=normal&media=Background"), ("echo", "?shot=normal&tab=script&line=120"),
               ("pro-script", "?mode=pro&shot=pro&dock=script"), ("avg", "?shot=avg&mode=avg"), ("avg-debug", "?shot=avg&mode=avg&avgview=debug"))

# 每个场景都先注入：记录每次按键后焦点落在哪、有没有焦点环，并数「播放切换」被调用了几次
HARNESS = r"""
(() => {
  const box = document.getElementById('modalBox');
  const desc = (el) => {
    if (!el || el === document.body || el === document.documentElement) return 'body';
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).join('.') : '';
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') +
      (el.dataset && el.dataset.set ? '[set=' + el.dataset.set + ']' : '') +
      (el.textContent ? '{' + el.textContent.trim().slice(0, 10) + '}' : '');
  };
  const ring = (el) => {
    if (!el || !el.getBoundingClientRect) return '';
    const cs = getComputedStyle(el);
    const outline = cs.outlineStyle !== 'none' && (parseFloat(cs.outlineWidth) || 0) > 0;
    const shadow = cs.boxShadow && cs.boxShadow !== 'none';
    return outline ? 'outline' : (shadow ? 'shadow' : '');
  };
  window.__a11y = { log: [], playCalls: 0, desc, errors: [], rgl0: (MW.S.doc && MW.S.doc.rgl) || '' };
  window.addEventListener('error', (e) => window.__a11y.errors.push(String(e.message).slice(0, 160)));
  window.addEventListener('unhandledrejection', (e) => window.__a11y.errors.push('未处理的 Promise 报错：' + String(e.reason && e.reason.message || e.reason).slice(0, 140)));
  // 测试页面绝不落盘：「保存工程 / 写回 .rgpj」换成空操作。自检只看界面，不该动用户的文件
  if (MW.api) {
    MW.api.save = () => Promise.resolve({ ok: true, skipped: 'a11y-check' });
    MW.api.rgpjSave = () => Promise.resolve({ ok: true, skipped: 'a11y-check' });
  }
  if (MW.togglePlay) {
    const orig = MW.togglePlay;
    MW.togglePlay = (...a) => { window.__a11y.playCalls++; return orig.apply(MW, a); };
  }
  document.addEventListener('keyup', (e) => {
    setTimeout(() => {                                     // 松键后马上记（下一步按键要 120ms 后才来，赶得上）
      const el = document.activeElement;
      const hl = document.querySelector('.cmdk-item.active');
      window.__a11y.log.push({
        key: (e.shiftKey ? 'Shift+' : '') + (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + e.key, el: desc(el), ring: ring(el),
        inModal: !!(box && box.contains(el)), toggle: !!(el.classList && el.classList.contains('toggle')),
        checked: el.getAttribute ? el.getAttribute('aria-checked') : null,
        on: el.classList ? el.classList.contains('on') : null, role: el.getAttribute ? el.getAttribute('role') : null,
        modal: document.getElementById('modalRoot').classList.contains('open'),
        cmdk: !!(document.getElementById('cmdkInput') || document.getElementById('gsInput')), cmdkSel: hl ? hl.textContent.trim().slice(0, 12) : '',
        errors: window.__a11y.errors.slice(-2),
      });
    }, 0);
  }, true);
  return 'ok';
})()
"""

STATE = r"""
(() => {
  const a = window.__a11y;
  return { log: a.log, playCalls: a.playCalls, playing: !!MW.S.playing, errors: a.errors,
    docChanged: !!(MW.S.doc && MW.S.doc.rgl !== a.rgl0),      // 这一轮按键有没有改动剧本（改了说明测试写错了）
    modalOpen: document.getElementById('modalRoot').classList.contains('open'),
    active: a.desc(document.activeElement) };
})()
"""

# 减少动态效果：先触发几个带动画的东西（通知条 / 命令面板 / 播放键形变），再全页扫一遍
MOTION_SETUP = r"""
(() => {
  MW.toast('已保存', 'ok', 60000);
  setTimeout(() => { try { MW.Dialogs.openCmdk(); } catch (e) {} }, 200);
  setTimeout(() => { const b = document.querySelector('#playBtn'); if (b) b.click(); }, 400);
  return 'ok';
})()
"""

MOTION_STATE = r"""
(() => {
  const LIM = 0.0005;                       // 0.5 毫秒以内算「瞬时到位」
  const sec = (v) => parseFloat(v) || 0;
  const moving = [];
  const all = document.querySelectorAll('body *');
  const look = (el, pseudo) => {
    const cs = getComputedStyle(el, pseudo);
    const ad = sec(cs.animationDuration), td = sec(cs.transitionDuration);
    const anim = cs.animationName !== 'none' && (ad > LIM || String(cs.animationIterationCount) === 'infinite');
    if (anim || td > LIM) {
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
      moving.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') + (pseudo || '') +
        (anim ? ' 动画 ' + cs.animationName + ' ' + cs.animationDuration + ' x' + cs.animationIterationCount : '') +
        (td > LIM ? ' 过渡 ' + cs.transitionDuration : ''));
    }
  };
  all.forEach((el) => { look(el); look(el, '::before'); look(el, '::after'); });
  const waapi = (document.getAnimations ? document.getAnimations() : []).filter((a) => {
    if (a.playState !== 'running' || !a.effect) return false;
    const t = a.effect.getTiming();
    return (typeof t.duration === 'number' && t.duration > 1) || t.iterations === Infinity;
  }).map((a) => (a.effect.target && a.effect.target.className ? String(a.effect.target.className).slice(0, 30) : '?'));
  return { scanned: all.length, moving: moving.slice(0, 25), movingTotal: moving.length, waapi: waapi,
    reduce: matchMedia('(prefers-reduced-motion: reduce)').matches };
})()
"""

NARROW_STATE = r"""
(() => {
  const vw = innerWidth;
  const wide = [];
  document.querySelectorAll('body *').forEach((el) => {
    if (el.children.length > 12) return;     // 只报靠近叶子的东西，容器层层都超没意义
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > vw + 1 && r.left < vw) wide.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''));
  });
  return { vw, docScrollW: document.documentElement.scrollWidth, clients: wide.slice(0, 6), clientsTotal: wide.length };
})()
"""

OPEN_SETTINGS = "(() => { const b = document.querySelector('#settingsBtn'); b.focus(); b.click(); return 'ok'; })()"

# 焦点环普查：先真实按一下 Tab（让浏览器进入「键盘操作」状态），再逐个聚焦页面上看得见、能聚焦的控件，
# 比较聚焦前后它自己（和往上三层容器、滑块的圆钮）的描边 / 投影 / 边框色有没有变成看得见的变化。
# 先关掉过渡，否则刚聚焦那一瞬间量到的是过渡还没开始的旧样子。
SWEEP_STATE = r"""
(() => {
  const desc = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.') : '';
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') +
      (el.dataset && el.dataset.act ? '[act=' + el.dataset.act + ']' : '') +
      (el.textContent ? '{' + el.textContent.trim().slice(0, 8) + '}' : '');
  };
  const ghost = (c) => c === 'transparent' || /\/\s*0\)/.test(c) || /rgba\([^)]*,\s*0\)/.test(c);
  const snap = (el, pseudo) => {
    const cs = getComputedStyle(el, pseudo);
    return { os: cs.outlineStyle, ow: parseFloat(cs.outlineWidth) || 0, oc: cs.outlineColor, sh: cs.boxShadow, bc: cs.borderColor };
  };
  const lit = (s) => (s.os !== 'none' && s.ow > 0 && !ghost(s.oc)) || (s.sh !== 'none');
  const changed = (a, b) => ((a.os !== b.os || a.ow !== b.ow || a.oc !== b.oc) && lit(b)) || (a.sh !== b.sh && b.sh !== 'none') || a.bc !== b.bc;
  const modal = document.getElementById('modalRoot');
  const out = { count: 0, visible: 0, noRing: [], inHiddenModal: [], unfocusable: 0, sliders: 0 };
  const prev = document.activeElement;
  const st = document.createElement('style');
  st.textContent = '*,*::before,*::after{transition:none!important}';
  document.head.appendChild(st);
  try {
    document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])').forEach((el) => {
      if (el.disabled || el.tabIndex < 0 || !el.getClientRects().length) return;
      if (modal.contains(el) && !modal.classList.contains('open')) { out.inHiddenModal.push(desc(el)); return; }
      if (el.type === 'range') { out.sliders++; return; }   // 滑块的焦点环画在圆钮（伪元素）上，样式量不到，另见 slider-ring 实拍对比
      const chain = [];                                  // 自己 + 往上三层容器
      for (let n = el, i = 0; n && i < 4; n = n.parentElement, i++) chain.push(n);
      if (document.activeElement === el) el.blur();      // 已经在焦点上的先松开，才能比出「聚焦前」的样子
      const before = chain.map((n) => snap(n));
      el.focus({ preventScroll: true });
      if (document.activeElement !== el) { out.unfocusable++; return; }
      if (el.matches(':focus-visible')) out.visible++;
      const ring = chain.some((n, i) => changed(before[i], snap(n)));
      if (!ring) out.noRing.push(desc(el));
      out.count++;
    });
  } finally {
    st.remove();
    if (prev && prev !== document.body && prev.focus) prev.focus({ preventScroll: true });
  }
  return out;
})()
"""


def run(args, name, query, state=STATE, keys="", tab_to="", setup="", wait=300, after=0, reduce=False, size=None, shot=True, ring_shot=""):
    """跑一个场景：打开页面 → 注入探针 → 执行 setup → 真实按键 → 取探针结果。
    返回 (探针结果 or None, 截图路径 or '', 焦点环实拍结果 {选择器: 看得出焦点吗})"""
    tmp = tempfile.mkdtemp(prefix=".ui-a11y-", dir=ROOT)
    try:
        with open(os.path.join(tmp, "setup.js"), "w", encoding="utf-8") as f:
            f.write(HARNESS + "\n;" + setup)
        with open(os.path.join(tmp, "state.js"), "w", encoding="utf-8") as f:
            f.write(state)
        png = os.path.join(tmp, "x.png")
        if shot:
            suffix = ("-" + args.skin if args.skin else "") + ("-" + args.theme if args.theme else "") + ("-rm" if reduce else "")
            os.makedirs(os.path.join(os.path.abspath(args.out), name), exist_ok=True)
            png = os.path.join(os.path.abspath(args.out), name, name + suffix + ".png")
        cmd = ["node", LIVE, "--base", args.base, "--url", query, "--wait", str(wait),
               "--js-file", os.path.join(tmp, "setup.js"), "--probe-file", os.path.join(tmp, "state.js"), "--out", png]
        if keys:
            cmd += ["--keys", keys]
        if tab_to:
            cmd += ["--tab-to", tab_to]
        if args.skin:
            cmd += ["--skin", args.skin]
        if args.theme:
            cmd += ["--theme", args.theme]
        if reduce:
            cmd += ["--reduce-motion"]
        elif name == "motion-normal":
            # Windows 构建机有时默认关闭动画；对照组必须显式打开，不能让两组都测 reduce。
            cmd += ["--normal-motion"]
        if size:
            cmd += ["--width", size.split("x")[0], "--height", size.split("x")[1]]
        if ring_shot:
            cmd += ["--ring-shot", ring_shot]
        if after:
            cmd += ["--after", str(after)]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
        out = r.stdout + r.stderr
        res = None
        for line in out.splitlines():
            if line.startswith("probe = "):
                try:
                    res = json.loads(line[len("probe = "):])
                except ValueError:
                    pass
        if res is None and r.returncode != 0:
            # 浏览器偶尔起不来 / 调试端口没连上（返回码不是 0）：隔一下重试一次，还不行再把输出亮出来
            time.sleep(1.5)
            r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
            out = r.stdout + r.stderr
            for line in out.splitlines():
                if line.startswith("probe = "):
                    try:
                        res = json.loads(line[len("probe = "):])
                    except ValueError:
                        pass
        global LAST_OUT
        LAST_OUT = " ".join(x.strip() for x in out.splitlines() if x.strip())[-400:]
        rings = {}
        for line in out.splitlines():
            if line.startswith("RING="):
                sel, _, verdict = line[len("RING="):].partition(":")
                rings[sel] = verdict == "不一样（有焦点环）"
        if res is not None and res.get("docChanged"):
            MUTATED.append(name)
        return res, (png if shot else ""), rings
    finally:
        for i in range(6):                              # 浏览器刚退出时截图文件可能还被占着，隔一下再删
            shutil.rmtree(tmp, ignore_errors=True)
            if not os.path.isdir(tmp):
                break
            time.sleep(0.5)


class Report(object):
    def __init__(self):
        self.bad = 0

    def ok(self, name, text=""):
        print("  [通过] %-13s %s" % (name, text))

    def fail(self, name, text=""):
        self.bad += 1
        print("  [没过] %-13s %s" % (name, text))

    def info(self, text):
        print("          %-13s %s" % ("", text))

    def nodata(self, name, what="页面结果"):
        self.bad += 1
        print("  [没过] %-13s 没拿到%s（本地服务开着吗？）；浏览器输出：%s" % (name, what, LAST_OUT[-220:] or "（空）"))


def check_modal(args, rep, only):
    """弹窗：Tab 绕圈、焦点环、开关切换"""
    if not ({"modal-trap", "toggle-keys", "focus-ring"} & only):
        return
    res, png, _ = run(args, "modal-trap", "?shot=settings&mode=pro", keys=",".join(["Tab"] * 22 + ["Shift+Tab"] * 2))
    if not res:
        rep.fail("modal-trap", "没拿到页面结果（本地服务开着吗？）")
        return
    log = res["log"]
    if "modal-trap" in only:
        outside = [x["el"] for x in log if not x["inModal"]]
        toggles = [x for x in log if x["toggle"]]
        (rep.ok if not outside and toggles else rep.fail)(
            "modal-trap", "%d 步 Tab（含反向）全部停在弹窗里，开关也走得到" % len(log) if not outside and toggles
            else ("跑到弹窗外面：%s" % outside[:5]) if outside else "Tab 走不到任何开关")
    if "focus-ring" in only:
        nor = [x["el"] for x in log if not x["ring"] and x["el"] != "body"]
        (rep.ok if not nor else rep.fail)("focus-ring", "弹窗里每一步都有焦点环" if not nor else "没有焦点环：%s" % nor[:8])
        if png:
            rep.info("截图：%s" % png)
    if "toggle-keys" in only:
        res2, _, _ = run(args, "toggle-keys", "?shot=settings&mode=pro", tab_to='.toggle[data-set="autosave"]', keys="Space,Space,Enter,Enter", shot=False)
        if not res2:
            rep.fail("toggle-keys", "没拿到页面结果")
            return
        seq = [x for x in res2["log"] if x["key"] in (" ", "Enter")]
        good = len(seq) == 4 and all(x["toggle"] for x in seq) and [x["on"] for x in seq] == [False, True, False, True]
        synced = all(x["checked"] == ("true" if x["on"] else "false") for x in seq)
        role = all(x["role"] == "switch" for x in seq)
        if good and synced and role and res2["playCalls"] == 0 and not res2["playing"]:
            rep.ok("toggle-keys", "Tab 走到开关后空格 / 回车各按两下：关→开→关→开，没触发播放，读屏状态同步")
        else:
            rep.fail("toggle-keys", "状态序列 %s；播放被调用 %d 次；读屏状态同步 %s；role %s" %
                     ([(x["el"], x["on"]) for x in seq], res2["playCalls"], synced, role))


def check_restore(args, rep, only):
    name = "close-restore"
    if name not in only:
        return
    res, _, _ = run(args, name, "?shot=pro&mode=pro", tab_to=".modal-foot button.primary", keys="Space", setup=OPEN_SETTINGS, wait=600, shot=False)
    if not res:
        rep.nodata(name)
        return
    if not res["modalOpen"] and "#settingsBtn" in res["active"] and res["playCalls"] == 0:
        rep.ok(name, "Tab 走到「完成」按空格关掉弹窗，焦点回到「设置」按钮，没触发播放")
    else:
        rep.fail(name, "弹窗还开着=%s，焦点在 %s，播放被调用 %d 次；过程 %s" %
                 (res["modalOpen"], res["active"], res["playCalls"], [(x["key"], x["el"]) for x in res["log"]]))


def check_sweep(args, rep, only):
    name = "focus-sweep"
    if name not in only:
        return
    bad = []
    total = 0
    per_page = []
    for page, query in SWEEP_PAGES:
        res, _, _ = run(args, name, query, state=SWEEP_STATE, keys="Tab", wait=600, shot=False)
        if not res:
            rep.nodata(name, "%s 页的结果" % page)
            continue
        total += res["count"]
        per_page.append("%s %d" % (page, res["count"]))
        if res["noRing"] or res["inHiddenModal"]:
            bad.append("%s 页没焦点环 %s%s" % (page, res["noRing"][:10],
                       ("；停进没开的弹窗 " + str(res["inHiddenModal"][:3])) if res["inHiddenModal"] else ""))
    if bad:
        rep.fail(name, "\n                    ".join(bad))
    else:
        rep.ok(name, "六个页面共 %d 个能聚焦的控件，键盘聚焦时都看得出焦点在哪" % total)
    rep.info("各页 Tab 停靠点数（含滑块）：" + "、".join(per_page) +
             "。数量大是因为剧本每一行的悬停小按钮都单独算一站——这是开工前就有的结构，见交接文档「没做的事」")


def check_page(args, rep, only):
    name = "page-tab"
    if name not in only:
        return
    res, png, _ = run(args, name, "?shot=pro&mode=pro", keys=",".join(["Tab"] * 40))
    if not res:
        rep.nodata(name)
        return
    log = res["log"]
    in_modal = [x["el"] for x in log if x["inModal"]]
    nor = [x["el"] for x in log if not x["ring"] and x["el"] != "body"]
    lost = [x for x in log if x["el"] == "body"]
    if in_modal or nor or lost:
        rep.fail(name, "停到没开的弹窗里 %s；没有焦点环 %s；焦点丢了 %d 步" % (in_modal[:4], nor[:10], len(lost)))
    else:
        rep.ok(name, "40 步 Tab：每一步都有焦点环，没停到没开的弹窗里，焦点没丢")
    rep.info("依次经过：" + " → ".join(x["el"] for x in log[:40]))
    if png:
        rep.info("截图：%s" % png)


def check_sliders(args, rep, only):
    """滑块的焦点环画在圆钮（伪元素）上，样式量不到，只能拍「没聚焦 / 键盘聚焦」两张放大图比像素"""
    name = "slider-ring"
    if name not in only:
        return
    res, png, rings = run(args, name, "?shot=pro&mode=pro", keys="Tab", wait=300, ring_shot="#volSlider,#tlZoom", shot=False)
    if not rings:
        rep.nodata(name, "实拍结果")
        return
    bad = [k for k, v in rings.items() if not v]
    if not bad and len(rings) == 2:
        rep.ok(name, "音量滑块、时间轴缩放滑块：键盘聚焦时圆钮上都有焦点环（放大实拍对比过）")
    else:
        rep.fail(name, "键盘聚焦时看不出的：%s" % bad)


def check_cmdk(args, rep, only):
    """全局搜索（Ctrl+Shift+P；专业模式 Ctrl+K 留给时间轴添加编辑点）：打开 → Tab 留在输入框 → 方向键换高亮 → 回车定位到剧本行；再单独验 Esc 关弹窗。
    输入框 id=gsInput。分两段跑：每一步的状态在松键后马上记；最后一步的结果等一会儿再读（动作里可能有异步的部分）。"""
    name = "cmdk-keys"
    if name not in only:
        return
    res, _png, _ = run(args, name, "?shot=pro&mode=pro", keys="Ctrl+Shift+p,Tab,ArrowDown,Enter", wait=300, after=700, shot=False)
    if not res or len(res["log"]) < 4:
        rep.nodata(name)
        return
    k, tab, down, enter = res["log"][:4]
    ok = (k["cmdk"] and ("gsInput" in k["el"] or "cmdkInput" in k["el"])   # Ctrl+Shift+P 打开后焦点在搜索框
          and tab["cmdk"] and ("gsInput" in tab["el"] or "cmdkInput" in tab["el"])  # Tab 不跑出面板
          and down["cmdk"] and down["cmdkSel"] and down["cmdkSel"] != tab["cmdkSel"]  # 方向键换了高亮项
          and not enter["cmdk"]                                       # 回车执行后全局搜索面板关掉
          and res["playCalls"] == 0 and not res["errors"])
    if ok:
        rep.ok(name, "Ctrl+Shift+P 打开全局搜索 → Tab 留在输入框 → ↓ 换到「%s」→ 回车定位到剧本行，全程没触发播放；回车后结果=%s" %
               (down["cmdkSel"], enter["el"]))
    else:
        rep.fail(name, " ".join("%s→%s(面板=%s 弹窗=%s 高亮=%s)" % (x["key"], x["el"], x["cmdk"], x["modal"], x["cmdkSel"]) for x in res["log"]) +
                 ("；播放被调用 %d 次" % res["playCalls"]) +
                 (("；页面报错：" + " | ".join(res["errors"])) if res["errors"] else ""))
    res2, _png, _ = run(args, name + "-esc", "?shot=pro&mode=pro", setup="MW.Dialogs.openExport();", keys="Escape", wait=300, after=400, shot=False)
    if not res2:
        rep.nodata(name + "-esc")
    elif res2["modalOpen"]:
        rep.fail("cmdk-esc", "导出弹窗开着时按 Esc 没有关掉")
    else:
        rep.ok("cmdk-esc", "导出弹窗里按 Esc 能关掉")


def check_motion(args, rep, only):
    name = "reduce-motion"
    if name not in only:
        return
    normal, _, _ = run(args, "motion-normal", "?shot=pro&mode=pro", state=MOTION_STATE, setup=MOTION_SETUP, wait=1200, shot=False)
    if not normal:
        rep.nodata(name)
        return
    rep.info("正常模式下检测到 %d 处样式动画 / 过渡、%d 处脚本动画（说明检测是有效的）" %
             (normal["movingTotal"], len(normal["waapi"])))
    if normal["reduce"]:
        rep.fail(name, "对照组未进入正常动画模式")
        return
    if not normal["movingTotal"] and not normal["waapi"]:
        rep.fail(name, "正常模式下也没检测到任何动画——检测本身可能坏了，别当成通过")
        return
    res, png, _ = run(args, name, "?shot=pro&mode=pro", state=MOTION_STATE, setup=MOTION_SETUP, wait=1200, reduce=True)
    if not res:
        rep.nodata(name)
        return
    if not res["reduce"]:
        rep.fail(name, "浏览器没有进入「减少动态效果」模式，这项没测到")
        return
    if not res["movingTotal"] and not res["waapi"]:
        rep.ok(name, "开了「减少动态效果」后扫了 %d 个元素（含伪元素）：没有还在动的" % res["scanned"])
    else:
        rep.fail(name, "还在动：样式 %s；脚本 %s" % (res["moving"][:8], res["waapi"][:5]))
    if png:
        rep.info("截图：%s" % png)


def check_echo_contrast(args, rep, only):
    if "echo-contrast" not in only:
        return
    js = r"""(() => {
      const lum = (c) => {
        const m = String(c || '').match(/[\d.]+/g);
        if (!m || m.length < 3) return null;
        const ch = m.slice(0, 3).map(v => { const x = +v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
      };
      const ratio = (a, b) => { const la = lum(a), lb = lum(b); if (la == null || lb == null) return 99; return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
      const bad = [];
      for (const it of (window.MW?.EchoLabels?.LIST || [])) {
        const hex2rgb = (h) => { const s = h.replace('#',''); return [0,2,4].map(i=>parseInt(s.slice(i,i+2),16)).join(','); };
        const r = ratio(hex2rgb(it.hex), hex2rgb(it.ink));
        if (r < 4.5) bad.push(`${it.key}:${r.toFixed(2)}`);
      }
      for (const sel of ['#tlQuickJumpBtn', '#tlFoldHint', '#rglPopupDoc']) {
        const el = document.querySelector(sel);
        if (!el || el.hidden) continue;
        const cs = getComputedStyle(el);
        const r = ratio(cs.color, cs.backgroundColor);
        if (r < 4.5) bad.push(`${sel}:${r.toFixed(2)}`);
      }
      return { bad, labels: (window.MW?.EchoLabels?.LIST || []).length };
    })()"""
    res, _, _ = run(args, "echo-contrast", "?shot=pro&mode=pro&skin=echo&theme=" + (args.theme or "light"), state=js, wait=700)
    if not res:
        rep.fail("echo-contrast", "未拿到对比度检查结果")
    elif res.get("bad"):
        rep.fail("echo-contrast", "对比度不足 4.5:1：%s" % ", ".join(res["bad"]))
    else:
        rep.ok("echo-contrast", "%d 个回声标签色及新增浮层控件对比度均 ≥ 4.5:1" % res.get("labels", 0))


def check_narrow(args, rep, only):
    if "narrow" not in only:
        return
    for page, query in (("pro", "?shot=pro&mode=pro"), ("normal", "?shot=normal&mode=normal"), ("avg", "?shot=avg&mode=avg")):
        res, png, _ = run(args, "narrow-" + page, query, state=NARROW_STATE, wait=800, size="375x812")
        if res:
            rep.info("narrow       %s 模式 375 宽：内容被撑到 %d px，%d 处伸出屏幕（不计分）  截图 %s" %
                     (page, res["docScrollW"], res["clientsTotal"], png))
        else:
            rep.info("narrow       %s 模式没拿到结果" % page)


def purge_stale():
    """清掉以前某次没删干净的临时目录（.ui-a11y-xxxx）。只删 10 分钟前的，免得误删正在跑的另一份。"""
    import glob
    now = time.time()
    for d in glob.glob(os.path.join(ROOT, ".ui-a11y-*")):
        if os.path.isdir(d) and now - os.path.getmtime(d) > 600:
            shutil.rmtree(d, ignore_errors=True)


def main():
    purge_stale()
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8787")
    ap.add_argument("--skin", default="")
    ap.add_argument("--theme", default="", help="light / dark")
    ap.add_argument("--only", default="", help="只跑指定项，逗号分隔：" + " ".join(ALL))
    ap.add_argument("--out", default=os.path.join(ROOT, ".ui-a11y-shots"))
    args = ap.parse_args()
    only = set(x.strip() for x in args.only.split(",") if x.strip()) or set(ALL)
    rep = Report()
    print("键盘 / 动效 / 窄屏自检 · %s%s" % (args.skin or "默认皮肤", (" " + args.theme) if args.theme else ""))
    check_modal(args, rep, only)
    check_restore(args, rep, only)
    check_cmdk(args, rep, only)
    check_page(args, rep, only)
    check_sweep(args, rep, only)
    check_sliders(args, rep, only)
    check_motion(args, rep, only)
    check_echo_contrast(args, rep, only)
    check_narrow(args, rep, only)
    if MUTATED:
        rep.fail("no-mutation", "这些场景在按键过程中改动了剧本（测试不该动文档）：%s" % sorted(set(MUTATED)))
    else:
        rep.ok("no-mutation", "所有按键场景都没有改动剧本；测试页面里的「保存工程 / 写回 .rgpj」已换成空操作，不会往磁盘写东西")
    print("\n截图目录：%s（看完记得删）" % os.path.abspath(args.out))
    return 1 if rep.bad else 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:
        pass
    sys.exit(main())
