/* native-chrome.js 行为自测：纯 Node + vm，不需要浏览器。
 * 用法：node tools/test_native_chrome.mjs
 * 覆盖：桌面严格模式 / 浏览器调试模式 / 业务 defaultPrevented 让路 / 拖文件。
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = new URL('../frontend/js/native-chrome.js', import.meta.url);
const code = readFileSync(SRC, 'utf8');

/** 在指定环境里跑一遍脚本，返回 MW.NativeChrome 与捕获到的监听器 */
function load({ search = '', tauri = false } = {}) {
  const listeners = {};
  const win = {
    MW: {},
    location: { search },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
  };
  if (tauri) win.__TAURI_INVOKE__ = () => {};
  const sandbox = { window: win, URLSearchParams, location: win.location, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { api: win.MW.NativeChrome, listeners };
}

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (got === want) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, '=>', JSON.stringify(got), 'want', JSON.stringify(want)); }
}

const desk = load({ tauri: true }).api;        // 桌面严格
const web = load({}).api;                       // 浏览器调试
const force = load({ search: '?native=1' }).api; // 浏览器里强制严格
const dev = load({ tauri: true, search: '?dev=1' }).api; // 桌面临时调试

eq('desktop.isTauri', desk.isTauri, true);
eq('desktop.allowDevTools', desk.allowDevTools, false);
eq('web.allowDevTools', web.allowDevTools, true);
eq('force.allowDevTools', force.allowDevTools, false);
eq('dev.allowDevTools', dev.allowDevTools, true);

// 桌面：浏览器外壳键被拦
eq('desk F5 刷新', desk.probe('F5', { code: 'F5' }), '刷新');
eq('desk Ctrl+R 刷新', desk.probe('r', { ctrl: true }), '刷新');
eq('desk F12 开发者工具', desk.probe('F12', { code: 'F12' }), '开发者工具');
eq('desk Ctrl+Shift+I 开发者工具', desk.probe('I', { ctrl: true, shift: true }), '开发者工具');
eq('desk Ctrl+U 查看源码', desk.probe('u', { ctrl: true }), '查看源码');
eq('desk Ctrl+P 打印', desk.probe('p', { ctrl: true }), '打印');
eq('desk F11 全屏', desk.probe('F11', { code: 'F11' }), '浏览器全屏');
eq('desk Ctrl+0 缩放', desk.probe('0', { ctrl: true }), '浏览器缩放');
eq('desk Alt+Left 后退', desk.probe('ArrowLeft', { code: 'ArrowLeft', alt: true }), '后退前进');

// 业务让路：只要 defaultPrevented，一律放行（AVG F5 / Ctrl+P 搜索等）
eq('业务已拦 F5 放行', desk.probe('F5', { code: 'F5', prevented: true }), '');
eq('业务已拦 Ctrl+P 放行', desk.probe('p', { ctrl: true, prevented: true }), '');
eq('业务已拦 F12 放行', desk.probe('F12', { code: 'F12', prevented: true }), '');

// 普通业务键不受影响
eq('普通空格放行', desk.probe(' '), '');
eq('Ctrl+S 放行(业务保存)', desk.probe('s', { ctrl: true }), '');
eq('Ctrl+F 放行(业务搜索)', desk.probe('f', { ctrl: true }), '');

// 浏览器调试模式：开发者工具放行，刷新仍拦
eq('web F12 放行', web.probe('F12', { code: 'F12' }), '');
eq('web Ctrl+Shift+I 放行', web.probe('I', { ctrl: true, shift: true }), '');
eq('web F5 仍拦', web.probe('F5', { code: 'F5' }), '刷新');
eq('force F12 拦', force.probe('F12', { code: 'F12' }), '开发者工具');
eq('dev F12 放行', dev.probe('F12', { code: 'F12' }), '');

// 拖文件导航：window 冒泡监听器存在，且对未被业务处理的 Files 拖放做 preventDefault
{
  const { listeners } = load({ tauri: true });
  eq('dragover 监听器已注册', (listeners.dragover || []).length, 1);
  eq('drop 监听器已注册', (listeners.drop || []).length, 1);
  const fire = (type, e) => listeners[type].forEach((fn) => fn(e));
  let prevented = 0;
  const drag = { dataTransfer: { types: ['Files'], dropEffect: 'copy' }, defaultPrevented: false,
                 preventDefault() { this.defaultPrevented = true; prevented++; } };
  fire('dragover', drag);
  eq('非投放区 Files 拖入被拦', prevented > 0 && drag.dataTransfer.dropEffect === 'none', true);
  let prevented2 = 0;
  const biz = { dataTransfer: { types: ['Files'] }, defaultPrevented: true,
                preventDefault() { prevented2++; } };
  fire('drop', biz);
  eq('业务已收下的 drop 不重复拦', prevented2, 0);
  let prevented3 = 0;
  const text = { dataTransfer: { types: ['text/plain'] }, defaultPrevented: false,
                 preventDefault() { prevented3++; } };
  fire('drop', text);
  eq('纯文本拖放不拦', prevented3, 0);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
