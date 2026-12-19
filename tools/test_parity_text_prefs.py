"""Parity regression for preferences.js Echo key/default alignment and text/pref helpers.

Run with: py -3 -B tools/test_parity_text_prefs.py
No browser, desktop, network or user project is touched.
"""
from pathlib import Path
import ast
import json
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PREFS = ROOT / "frontend" / "js" / "preferences.js"
ECHO_CFG = ROOT / "回声工坊源码参考" / "core" / "ProjConfig.py"
if not ECHO_CFG.is_file():
    ECHO_CFG = ROOT / "tools/parity/echo_snapshot/core/ProjConfig.py"


def echo_preference_dicts():
    tree = ast.parse(ECHO_CFG.read_text(encoding="utf-8"))
    out = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef) and node.name == "Preference":
            for stmt in node.body:
                if isinstance(stmt, ast.Assign):
                    for target in stmt.targets:
                        if isinstance(target, ast.Name) and target.id in ("default", "keyword"):
                            out[target.id] = ast.literal_eval(stmt.value)
    assert "default" in out and "keyword" in out, "ProjConfig.Preference 解析失败"
    return out["default"], out["keyword"]


def check_echo_alignment():
    default, keyword = echo_preference_dicts()
    assert default["crf"] == 24 and keyword["crf"] == "Export.crf"
    assert default["import_mode"] == "add" and keyword["import_mode"] == "Edit.import_mode"
    assert default["export_srt"] is False and keyword["export_srt"] == "Export.export_srt"
    assert default["alphaexp"] is False and keyword["alphaexp"] == "Export.alpha_export"
    assert default["rename_boardcast"] == "ask" and keyword["rename_boardcast"] == "Edit.rename_boardcast"
    src = PREFS.read_text(encoding="utf-8")
    for needle in (
        "echo:'Export.crf',label:'视频质量（越低越清晰）',def:24",
        "echo:'Edit.import_mode',label:'媒体导入方式',def:'add'",
        "echo:'Export.export_srt'",
        "echo:'Export.alpha_export'",
        "echo:'Edit.rename_boardcast'",
    ):
        assert needle in src, f"preferences.js 缺少 Echo 对齐定义: {needle}"
    assert "echo:'Export.alphaexp'" not in src.replace("echoAliases:['Export.alphaexp']", "")
    print("Echo ProjConfig keys/defaults aligned: PASS")


NODE_HARNESS = r"""
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const src = fs.readFileSync(process.argv[1], 'utf8');
function load(store = {}) {
  const localStorage = {
    getItem: (k) => Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null,
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  const ctx = {
    window: {}, localStorage, location: { search: '' }, URLSearchParams,
    document: { documentElement: {}, body: null }, console,
  };
  ctx.window.MW = { esc: (s) => String(s == null ? '' : s) };
  ctx.MW = ctx.window.MW;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.MW.Preferences;
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const prefs = load();
assert.strictEqual(prefs.current.movieCrf, 24, 'Echo Export.crf 默认 24');
assert.strictEqual(prefs.current.importMode, 'add', 'Echo Edit.import_mode 默认 add');
assert.strictEqual(prefs.current.alphaexp, false);
assert.strictEqual(prefs.current.movieSrt, false);
assert.strictEqual(prefs.current.renameBroadcast, 'ask');

// Echo preference.json: Export.alpha_export 是正确键；旧别名 Export.alphaexp 兼容读取。
let inspected = prefs.inspect({
  'System.theme': 'rplgendark',
  'Edit.import_mode': 'replace',
  'Export.alpha_export': true,
  'Export.crf': 23,
  'Export.export_srt': true,
  'Edit.rename_boardcast': 'yes',
  'Aliyun.accesskey': 'secret',
  'Unknown.foo': 1,
  'Export.hwaccels': 'bad',
});
assert.deepStrictEqual(plain(inspected.skip), { private: 1, unknown: 1, bad: 1 });
assert.strictEqual(inspected.result.theme, 'dark');
assert.strictEqual(inspected.result.importMode, 'replace');
assert.strictEqual(inspected.result.alphaexp, true);
assert.strictEqual(inspected.result.movieCrf, 23);
assert.strictEqual(inspected.result.movieSrt, true);
assert.strictEqual(inspected.result.renameBroadcast, 'yes');
assert.ok(!('Aliyun.accesskey' in inspected.result));

let legacy = prefs.inspect({ 'Export.alphaexp': true });
assert.strictEqual(legacy.result.alphaexp, true, '旧 alphaexp 键向后兼容');
assert.strictEqual(legacy.skip.unknown, 0);

// Echo 的 import_mode 只有 add/replace；旧 copy/link 视为无效而回退默认。
for (const bad of ['copy', 'link']) {
  const r = prefs.inspect({ 'Edit.import_mode': bad });
  assert.strictEqual(r.skip.bad, 1, bad);
  assert.ok(!('importMode' in r.result));
}
for (const good of ['add', 'replace']) {
  const r = prefs.inspect({ 'Edit.import_mode': good });
  assert.strictEqual(r.result.importMode, good);
  assert.strictEqual(r.skip.bad, 0);
}

// mw-preferences/1 本机导出格式仍可往返。
const own = prefs.inspect({
  format: 'mw-preferences/1',
  settings: { movieCrf: 24, importMode: 'replace', alphaexp: true, movieSrt: true },
});
assert.deepStrictEqual(plain(own.result), {
  movieCrf: 24, importMode: 'replace', alphaexp: true, movieSrt: true,
});
assert.deepStrictEqual(plain(own.skip), { private: 0, unknown: 0, bad: 0 });

// 旧本机存储 link 回退到默认 add；无法读取时仍给默认值。
const oldStore = load({ 'mw.importMode': 'link' });
assert.strictEqual(oldStore.current.importMode, 'add');
assert.throws(() => prefs.inspect([]));
console.log('preferences.js Echo key/default migration: PASS');
"""


def check_preferences_js():
    node = subprocess.run(
        ["node", "-e", NODE_HARNESS, str(PREFS)],
        capture_output=True, text=True, encoding="utf-8", timeout=30,
    )
    if node.returncode != 0:
        sys.stdout.write(node.stdout)
        sys.stderr.write(node.stderr)
        raise SystemExit("preferences.js 行为断言失败")
    print(node.stdout.strip())


if __name__ == "__main__":
    check_echo_alignment()
    check_preferences_js()
    # Kernel-level text/media/importer parity assertions live in Rust #[cfg(test)]
    # (richtext::tests, layout::tests, media::tests, importer::tests).
    print("parity text/prefs checks: PASS")
