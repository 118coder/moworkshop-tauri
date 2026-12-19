#!/usr/bin/env node
// 摸工坊 · 真实时间拍照（调试协议驱动 Edge）
// ------------------------------------------------------------
// tools/ui_snapshot.py 和 ui_scene.py 用的是无头浏览器的「虚拟时钟」，动画走的不是真实时间，
// 截到的可能是动效走到一半的样子；个别带动画的页面还会一直等不到「画完」。
// 这个脚本用调试协议（CDP）按「真实时间」驱动浏览器：打开页面 → 等一下 → 执行一段 JS → 再等动画走完 → 截图。
// 想看动效结束后的真实样子、或者 ui_scene.py 超时的时候用它。
//
// 用法：
//   node tools/ui_skin/ui_live.mjs --base http://127.0.0.1:8787 --url "?shot=pro&mode=pro" --js "MW.Dialogs.openCmdk()" --out E:\\a.png
//   可选：--theme dark  --skin ink  --wait 2500（执行 JS 后再等多久，默认 1500ms）  --width 1600 --height 900
//         --js-file <js 文件>（JS 太长时放文件里）  --probe "<JS>" / --probe-file（按完键读一段值）  --keys "Tab,Tab,Space"
//         --tab-to "<选择器>"（一直按 Tab 直到焦点落到它上面；先于 --keys 执行）  --after <毫秒>（按完键再等一会儿才读结果 / 截图）
//         --reduce-motion（模拟系统开了「减少动态效果」）
//         --zoom "<选择器>,<倍数>,<留白>"（局部放大截图）  --ring-shot "<选择器>,<选择器>"（控件聚焦前后各拍一张，比较像素）
//         --audit 只跑界面审计（配合 tools/ui_skin/ui_audit.py --live）
// 键盘 / 动效 / 窄屏的整套检查已经封装成 tools/ui_skin/ui_a11y.py，一般直接跑它。
// 依赖：本机 Microsoft Edge、Node 22 以上（自带 WebSocket）。先启动本地服务。
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
if (!EDGE) { console.error('找不到 Microsoft Edge'); process.exit(2); }

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
  return acc;
}, []));
const base = args.base || 'http://127.0.0.1:8787';
if (!args.url || (!args.out && !args.audit)) { console.error('用法：--url "<网址参数>" --out <png> [--js "<JS>"] [--theme light|dark] [--skin 名字]；或 --url "…" --audit 只跑审计'); process.exit(2); }
const waitMs = Number(args.wait || 1500);
const width = Number(args.width || 1600), height = Number(args.height || 900);

const q = new URLSearchParams(args.url.replace(/^\?/, ''));
if (args.skin) q.set('skin', args.skin);
if (args.theme) q.set('theme', args.theme);
const url = base + '/' + (q.toString() ? '?' + q.toString() : '');

// 临时用户数据目录：默认放项目盘下的 .ui-live-profile-xxxx，不占 C 盘
const projectRoot = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const profile = mkdtempSync(path.join(projectRoot, '.ui-live-profile-'));
const port = 9400 + Math.floor(Math.random() * 400);
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-extensions',
  // 无头窗口会被浏览器当成「后台 / 被遮住的窗口」：定时器、动画帧被节流，页面自己做的聚焦会拖到下一次输入之后才生效，
  // 按键测试就会时对时错。下面几个开关把它当成正常前台窗口。
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank',
], { stdio: 'ignore' });

let ws, nextId = 1;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

try {
  // 等调试端口就绪，拿到页面目标
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch (e) { /* 端口还没开 */ }
  }
  if (!target) throw new Error('浏览器的调试端口一直没连上');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('调试通道连不上')); });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (args['reduce-motion'] || args['normal-motion']) {
    // 模拟系统开了「减少动态效果」
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: args['reduce-motion'] ? 'reduce' : 'no-preference' }] });
  }

  const loaded = new Promise((res) => {
    const prev = ws.onmessage;
    ws.onmessage = (ev) => {
      prev(ev);
      const m = JSON.parse(ev.data);
      if (m.method === 'Page.loadEventFired') res();
    };
  });
  await send('Page.navigate', { url });
  await Promise.race([loaded, sleep(15000, undefined, {ref:false})]);
  await sleep(1500);                                   // 等业务脚本把界面画完、皮肤增强器挂好

  if (args.audit) {
    // 审计模式：不截图，等页面里的 js/ui-audit.js 把结果写进 #auditOut 再取走
    let text = '';
    for (let i = 0; i < 80 && !text; i++) {
      await sleep(250);
      const r = await send('Runtime.evaluate', { expression: "(function(){var p=document.getElementById('auditOut');return p?p.textContent:''})()", returnByValue: true });
      text = (r.result && r.result.value) || '';
    }
    console.log('AUDIT_JSON=' + (text || '{}'));
  } else {
    if (args['js-file']) args.js = readFileSync(args['js-file'], 'utf8');       // JS 太长时放文件里，免得命令行引号打架
    if (args['probe-file']) args.probe = readFileSync(args['probe-file'], 'utf8');
    if (args.js) {
      const r = await send('Runtime.evaluate', { expression: args.js, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) console.error('JS 执行出错：', r.exceptionDetails.text, r.exceptionDetails.exception && r.exceptionDetails.exception.description);
      else if (r.result && r.result.value !== undefined) console.log('JS 返回：', JSON.stringify(r.result.value).slice(0, 300));
    }
    await sleep(waitMs);                               // 按真实时间等动画走完
    if (args.keys || args['tab-to']) {
      // 真实按键（检查键盘操作）：--keys "Tab,Tab,Space,Enter,Escape,ArrowDown,Ctrl+k"（Shift+Tab 反向走）
      const KEYMAP = { Tab: ['Tab', 'Tab', 9], Enter: ['Enter', 'Enter', 13], Space: [' ', 'Space', 32], Escape: ['Escape', 'Escape', 27],
        ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowDown: ['ArrowDown', 'ArrowDown', 40], ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowRight: ['ArrowRight', 'ArrowRight', 39] };
      const MOD = { Shift: 8, Ctrl: 2, Alt: 1, Meta: 4 };
      const press = async (raw) => {                        // 真实按一个键：Tab / Space / Enter / Escape / 方向键 / 单个字母，可加 Shift+ Ctrl+ Alt+ 前缀
        if (!raw.trim()) return;                            // 首尾多出来的逗号不算键（空格要写 Space，别靠「逗号之间留空」）
        let name = raw.trim(), modifiers = 0;
        for (let m; (m = name.match(/^(Shift|Ctrl|Alt|Meta)\+(.+)$/));) { modifiers |= MOD[m[1]]; name = m[2]; }
        const [keyName, code, vk] = KEYMAP[name] || [name.toLowerCase(), 'Key' + name.toUpperCase(), name.toUpperCase().charCodeAt(0)];
        const base = { key: keyName, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(keyName.length === 1 && !modifiers ? { text: keyName } : {}) });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
        await sleep(120);
      };
      if (args['tab-to']) {
        // 一直按 Tab，直到焦点落到这个选择器的元素上（最多 60 步）——检查「某个控件键盘走不走得到」
        const hit = async () => {
          const r = await send('Runtime.evaluate', { returnByValue: true,
            expression: '(function(){var a=document.activeElement;return !!a&&a.matches(' + JSON.stringify(String(args['tab-to'])) + ')})()' });
          return !!(r.result && r.result.value);
        };
        for (let i = 0; i < 60 && !(await hit()); i++) await press('Tab');
      }
      for (const key of (args.keys ? String(args.keys).split(',') : [])) await press(key);
      if (Number(args.after || 0)) await sleep(Number(args.after));   // --after <毫秒>：按完键再等一会儿才读结果 / 截图
    }
    if (args.probe) {
      // 按键之后读一段 JS 的值（检查焦点落在哪、样式是什么）
      const r = await send('Runtime.evaluate', { expression: args.probe, returnByValue: true });
      if (r.exceptionDetails) console.error('probe 出错：', r.exceptionDetails.text);
      else console.log('probe = ' + JSON.stringify(r.result && r.result.value));
    }

    if (args['ring-shot']) {
      // 焦点环实拍对比：同一个控件「没聚焦 / 键盘聚焦」各拍一张放大图，像素不一样 = 看得出焦点在哪。
      // 滑块的圆钮是伪元素，脚本量不到它的样式，只能这样拍着比。要先按过 --keys Tab 让浏览器处于键盘操作状态。
      for (const raw of String(args['ring-shot']).split(',')) {
        const sel = raw.trim();
        const ev = (expression) => send('Runtime.evaluate', { expression, returnByValue: true });
        const box = (await ev('(function(){var e=document.querySelector(' + JSON.stringify(sel) + ');if(!e)return null;var r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()')).result.value;
        if (!box) { console.log('RING=' + sel + ':找不到这个元素'); continue; }
        const snap = async () => {
          await sleep(450);                               // 等焦点环的过渡走完
          const p = 12;
          const r = await send('Page.captureScreenshot', { format: 'png',
            clip: { x: Math.max(0, box[0] - p), y: Math.max(0, box[1] - p), width: box[2] + p * 2, height: box[3] + p * 2, scale: 4 } });
          return r.data;
        };
        await ev('(function(){if(document.activeElement&&document.activeElement.blur)document.activeElement.blur()})()');
        const off = await snap();
        await ev('(function(){document.querySelector(' + JSON.stringify(sel) + ').focus({preventScroll:true})})()');
        const on = await snap();
        console.log('RING=' + sel + ':' + (off === on ? '一样（看不出焦点）' : '不一样（有焦点环）'));
        const stem = String(args.out).replace(/\.png$/i, '');
        writeFileSync(stem + '.ring-off.png', Buffer.from(off, 'base64'));
        writeFileSync(stem + '.ring-on.png', Buffer.from(on, 'base64'));
      }
    }

    let clip = null;
    if (args.zoom) {
      // 局部放大截图：--zoom "<选择器>,<倍数>,<四周留白 px>"，看小控件（焦点环、圆钮）用
      const [sel, scale, pad] = String(args.zoom).split(',');
      const r = await send('Runtime.evaluate', { returnByValue: true,
        expression: '(function(){var r=document.querySelector(' + JSON.stringify(sel) + ').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()' });
      if (r.result && Array.isArray(r.result.value)) {
        const [x, y, w, h] = r.result.value, p = Number(pad || 12);
        clip = { x: Math.max(0, x - p), y: Math.max(0, y - p), width: w + p * 2, height: h + p * 2, scale: Number(scale || 3) };
      }
    }
    const shot = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
    writeFileSync(args.out, Buffer.from(shot.data, 'base64'));
    console.log(`已截图：${path.resolve(args.out)}（${width}×${height}，${args.skin || '默认皮肤'} ${args.theme || '默认明暗'}）`);
  }
} finally {
  try { ws && ws.close(); } catch (e) { /* ignore */ }
  try { edge.kill(); } catch (e) { /* ignore */ }
  await sleep(600);
  for (let i = 0; i < 5; i++) {                        // 浏览器退出有先后，文件句柄晚一点才放开
    try { rmSync(profile, { recursive: true, force: true }); break; } catch (e) { await sleep(400); }
  }
}
