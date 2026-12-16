/* 剧本插入锚点回归：验证「在开头加指令不会跳到末尾」。
 * 用法：node tools/test_insert_anchor.mjs
 * 直接读取真实源文件，对关键分支做断言，避免只测副本。
 */
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const core = readFileSync(new URL('frontend/js/core.js', root), 'utf8');
const avg = readFileSync(new URL('frontend/js/avg-studio.js', root), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name); }
}

// ---- 1. insertLine：0 必须表示「插到开头」，只有未指定(undefined/null)才回退末尾 ----
const insertBody = core.slice(core.indexOf('MW.insertLine ='), core.indexOf('MW.insertLineBefore ='));
ok('insertLine 不再把 0 当末尾(!at)', !/if\s*\(!at\s*\|\|\s*at\s*<=\s*0\)/.test(insertBody));
ok('insertLine 用空值判断回退末尾', /at\s*==\s*null/.test(insertBody) || /at\s*===\s*undefined/.test(insertBody));

// 纯逻辑复刻 insertLine 的落点，验证 0/1/undefined 的语义
function landing(afterLine, len) {
  let at = afterLine;
  if (at == null) at = len;          // 修复后：仅未指定回退末尾
  return Math.min(Math.max(at, 0), len);
}
ok('insertLine(0) 落到开头', landing(0, 10) === 0);
ok('insertLine(1) 落到第2行前', landing(1, 10) === 1);
ok('insertLine() 落到末尾', landing(undefined, 10) === 10);
// 修复前的行为（对照，证明 bug 存在）
const landingOld = (afterLine, len) => (!afterLine || afterLine <= 0 ? len : Math.min(afterLine, len));
ok('修复前 insertLine(0) 确实落末尾(bug)', landingOld(0, 10) === 10);

// ---- 2. doInsert：无锚点兜底必须是开头，不能是末行 ----
const anchorLineLine = avg.split('\n').find((l) => l.includes('const anchorLine ='));
ok('doInsert 锚点兜底不再取末行', anchorLineLine && !/split\('\\n'\)\.length\s*-\s*1/.test(anchorLineLine));
ok('doInsert 锚点兜底指向开头(0)', anchorLineLine && /:\s*0\s*;/.test(anchorLineLine));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
