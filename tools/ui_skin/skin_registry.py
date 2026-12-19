#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
摸工坊 · 皮肤登记表生成器

扫 frontend/skins/<皮肤名>/skin.json，生成 frontend/skins/index.js
（页面启动时读的那张表）。新增 / 删除 / 修改皮肤后跑一次。

用法：
  python tools/ui_skin/skin_registry.py            # 重新生成 index.js
  python tools/ui_skin/skin_registry.py --check    # 只校验不写：登记表过期或皮肤包不合规 → 退出码 1

皮肤包的规矩（名字以 _ 开头的目录是模板和公共件，不算皮肤）：
  skins/<名字>/skin.json    必须有，且 id 与目录名一致
  skins/<名字>/skin.css     入口文件（可用 entry 另指）
  skins/<名字>/enhance.js   写了 "enhance": true 才必须有
"""
import argparse
import glob
import json
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "frontend", "skins")
SCHEMES = ("light", "dark")


def load_skins(root=ROOT):
    skins, default = [], None
    for name in sorted(os.listdir(root)):
        d = os.path.join(root, name)
        meta = os.path.join(d, "skin.json")
        if name.startswith("_") or name.startswith(".") or not os.path.isdir(d) or not os.path.isfile(meta):
            continue
        with open(meta, encoding="utf-8") as f:
            j = json.load(f)
        where = "skins/%s/skin.json" % name
        for key in ("id", "name", "schemes"):
            if key not in j:
                raise SystemExit("%s 缺少字段 %s" % (where, key))
        if j["id"] != name:
            raise SystemExit("%s 的 id「%s」和目录名「%s」不一致" % (where, j["id"], name))
        if not j["schemes"] or any(s not in SCHEMES for s in j["schemes"]):
            raise SystemExit("%s 的 schemes 只能是 light / dark，且至少有一个" % where)
        entry = j.get("entry", "skin.css")
        if not os.path.isfile(os.path.join(d, entry)):
            raise SystemExit("%s 指向的入口 %s 不存在" % (where, entry))
        if j.get("enhance") and not os.path.isfile(os.path.join(d, "enhance.js")):
            raise SystemExit("%s 写了 enhance:true，但缺 enhance.js" % where)
        if not os.path.isfile(os.path.join(d, "tokens.css")):
            raise SystemExit("%s 所在目录缺 tokens.css" % where)
        if j.get("default"):
            if default:
                raise SystemExit("只能有一个皮肤标 default:true（现在是 %s 和 %s）" % (default, name))
            default = name
        skins.append({
            "id": j["id"],
            "name": j["name"],
            "accent": j.get("accent", "#888888"),
            "schemes": j["schemes"],
            "enhance": bool(j.get("enhance")),
            "desc": j.get("desc", ""),
            "entry": entry,
            "preview": preview_colors(d, j.get("accent", "#888888")),
        })
    if not default and skins:
        default = skins[0]["id"]
    return skins, default


def preview_colors(home, accent):
    """皮肤的代表色（亮色）：底色 / 面板 / 强调色 / 墨色。
    给设置里「外观」页的皮肤卡片画缩略图用——从 tokens.css（加上 vendor/ 里它引用的色板）里读，
    同名变量第一次出现的算亮色取值；解析不出来（color-mix 等）的退回默认灰或 skin.json 里的 accent。"""
    import re
    defs = {}
    files = sorted(glob.glob(os.path.join(home, "vendor", "*.css"))) + [os.path.join(home, "tokens.css")]
    for p in files:
        if not os.path.isfile(p):
            continue
        for m in re.finditer(r"(--[A-Za-z0-9_-]+)\s*:\s*([^;{}]+)", open(p, encoding="utf-8").read()):
            defs.setdefault(m.group(1), m.group(2).strip())

    def plain(v):
        v = v.strip()
        for _ in range(4):                       # 沿着 var(--x) 往下找，最多四层
            m = re.fullmatch(r"var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,[^()]*)?\)", v)
            if not m:
                break
            v = defs.get(m.group(1), "").strip()
        return v if re.fullmatch(r"#[0-9a-fA-F]{3,8}|rgba?\([^()]*\)", v) else ""

    return {
        "app": plain(defs.get("--bg-app", "")) or "#888888",
        "surface": plain(defs.get("--bg-surface", "")) or "#cccccc",
        "accent": plain(defs.get("--accent", "")) or accent,
        "ink": plain(defs.get("--fg-1", "")) or "#222222",
    }


def render(skins, default):
    rows = ",\n".join(
        "    { id: %s, name: %s, accent: %s, schemes: %s, enhance: %s, desc: %s, entry: %s, preview: %s }" % (
            json.dumps(s["id"], ensure_ascii=False), json.dumps(s["name"], ensure_ascii=False),
            json.dumps(s["accent"], ensure_ascii=False), json.dumps(s["schemes"]),
            "true" if s["enhance"] else "false", json.dumps(s["desc"], ensure_ascii=False),
            json.dumps(s["entry"], ensure_ascii=False), json.dumps(s["preview"]))
        for s in skins)
    return """/* 摸工坊 · 皮肤登记表（自动生成，不要手改）
   生成命令：python tools/ui_skin/skin_registry.py
   加新皮肤 = 在 frontend/skins/ 下放一个文件夹（skin.json + tokens.css + skin.css），再跑一次上面的命令。
   注意：index.html 里 <link data-skin> 必须排在本脚本前面——本脚本靠改那条链接的地址来换皮肤，
   排反了的话脚本执行时链接还没被解析到，启动时就不会换皮肤（skin_registry.py --check 会查）。 */
window.MOW_SKINS = {
  default: %s,
  skins: [
%s
  ]
};

/* 启动引导：在首帧画出来之前，把皮肤和明暗挂到 <html> 上，并把皮肤样式表指到对应文件夹。
   优先级：网址参数 ?skin= &theme=  >  上次的选择  >  默认皮肤 / 跟随系统 */
(function () {
  var reg = window.MOW_SKINS;
  if (!reg) return;
  var q;
  try { q = new URLSearchParams(location.search); } catch (e) { q = null; }
  function saved(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  var byId = {};
  (reg.skins || []).forEach(function (s) { byId[s.id] = s; });
  var id = (q && q.get('skin')) || saved('mw.skin') || reg.default;
  if (!byId[id]) id = reg.default;
  var pref = (q && q.get('theme')) || saved('mw.theme') || 'auto';
  if (pref !== 'auto' && pref !== 'light' && pref !== 'dark') pref = 'auto';
  var schemes = (byId[id] && byId[id].schemes) || ['light'];
  var resolved = pref === 'auto'
    ? (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : pref;
  if (schemes.indexOf(resolved) < 0) resolved = schemes[0];
  var root = document.documentElement;
  root.setAttribute('data-skin', id);
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-theme-pref', pref);
  var link = document.querySelector('link[data-skin]');
  if (link) link.setAttribute('href', 'skins/' + id + '/' + ((byId[id] && byId[id].entry) || 'skin.css'));
  else console.error('[skin] 没找到 <link data-skin>：index.html 里它必须排在 skins/index.js 的前面，否则启动时不会换皮肤');
  window.__MOW_SKIN_BOOT__ = { skin: id, pref: pref, resolved: resolved, fromUrl: !!(q && q.get('skin')) };
})();
""" % (json.dumps(default), rows)


INDEX = os.path.join(os.path.dirname(os.path.dirname(ROOT)), "index.html")


def check_index(path=INDEX):
    """index.html 里 <link data-skin> 必须出现在 skins/index.js 之前（原因见 render() 里的注释）。"""
    if not os.path.isfile(path):
        return None  # 不是标准布局的页面，不查
    html = open(path, encoding="utf-8").read()
    at_link = html.find("data-skin")
    at_script = html.find("skins/index.js")
    if at_link < 0 or at_script < 0:
        return 'index.html 里缺 <link data-skin> 或 <script src="skins/index.js">'
    if at_link > at_script:
        return 'index.html 里 <link data-skin> 排在了 skins/index.js 的后面：启动时不会换皮肤，请把链接挪到脚本前面'
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="只校验：登记表与皮肤包不一致时退出码 1")
    args = ap.parse_args()
    skins, default = load_skins()
    text = render(skins, default)
    out = os.path.join(ROOT, "index.js")
    bad = check_index()
    if bad:
        print("皮肤引入顺序有问题：" + bad)
        return 1
    if args.check:
        old = open(out, encoding="utf-8").read() if os.path.isfile(out) else ""
        if old.replace("\r\n", "\n") != text:
            print("登记表过期：请运行 python tools/ui_skin/skin_registry.py")
            return 1
        print("皮肤登记表 OK：%d 个皮肤（%s）" % (len(skins), ", ".join(s["id"] for s in skins)))
        return 0
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print("已生成 %s：%d 个皮肤（%s），默认 %s" % (out, len(skins), ", ".join(s["id"] for s in skins), default))
    return 0


if __name__ == "__main__":
    sys.exit(main())
