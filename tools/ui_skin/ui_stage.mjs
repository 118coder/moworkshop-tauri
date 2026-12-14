#!/usr/bin/env node
// 摸工坊 · 舞台效果拼图（给一段剧本，在指定的几帧各截一张，拼成一张图）
// ------------------------------------------------------------
// 调演出效果（粒子、幕布、转场、镜头……）时用：把剧本和要看的帧列出来，一次拿到全过程的拼图，
// 不用一帧一帧地拖进度条。只改浏览器内存里的剧本，不保存；拍完自动还原成原来的工程。
//
// 用法：
//   node tools/ui_skin/ui_stage.mjs --script 剧本.txt --frames "雨=20,幕布=40,转场=60" --out E:\a.png
//   可选：--cols 4（每行几张，默认 4）  --cell 384x216（每张多大，默认 384x216）
//         --base http://127.0.0.1:8787  --wait 1200（换剧本后等多久让素材加载，默认 1200ms）
//   --frames 里也可以写 "标签=起帧-止帧-步长"，如 雨中=0-60-15 表示第 0、15、30、45、60 帧
//          或「标签=L行号+偏移」，如 转场=L5+12 表示剧本第 5 行那句开始后第 12 帧
//   --crop 0,0,1000,760 只拍舞台左上角这一块（舞台坐标 1920×1080），看细节用
//   --keep 拍完不还原（一般不用）
// 依赖：本机 Microsoft Edge、Node 22 以上。先启动本地服务。
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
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
if (!args.script || !args.frames || !args.out) {
  console.error('用法：--script <剧本文件> --frames "标签=帧,…" --out <png> [--cols 4] [--cell 384x216]');
  process.exit(2);
}
const script = readFileSync(args.script, 'utf8');
const shots = [];
for (const part of String(args.frames).split(';')) {
  for (const item of part.split(',')) {
    // 「标签=第几行+偏移」：从剧本第几行那句的开头算（写效果时不用自己数帧）
    const byLine = item.trim().match(/^([^=]+)=L(\d+)(?:\+(\d+))?$/);
    if (byLine) { shots.push([`${byLine[1]} 第${byLine[2]}行${byLine[3] ? '+' + byLine[3] : ''}`, ['L', Number(byLine[2]), Number(byLine[3] || 0)]]); continue; }
    const m = item.trim().match(/^([^=]+)=(\d+)(?:-(\d+)(?:-(\d+))?)?$/);
    if (!m) continue;
    const [, label, a, b, step] = m;
    if (b != null) {
      const st = Math.max(1, Number(step || 1));
      for (let f = Number(a); f <= Number(b); f += st) shots.push([`${label} ${f}帧`, f]);
    } else shots.push([`${label} ${a}帧`, Number(a)]);
  }
}
if (!shots.length) { console.error('--frames 里没有可用的帧'); process.exit(2); }
const cols = Math.max(1, Number(args.cols || 4));
const [cellW, cellH] = String(args.cell || '384x216').split('x').map(Number);
// --crop x,y,w,h：只拍舞台的一块（舞台坐标 1920×1080），看立绘表情、文字这些细节用
const crop = /^\d+,\d+,\d+,\d+$/.test(String(args.crop || '')) ? String(args.crop).split(',').map(Number) : null;
const waitMs = Number(args.wait || 1200);
const pad = 12, labelH = 22;
const rows = Math.ceil(shots.length / cols);
const width = cols * (cellW + pad) + pad;
const height = rows * (cellH + labelH + pad) + pad;

const projectRoot = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const profile = mkdtempSync(path.join(projectRoot, '.ui-live-profile-'));
const port = 9400 + Math.floor(Math.random() * 400);
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-extensions',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--disable-features=CalculateNativeWinOcclusion', '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=1600,900`, 'about:blank',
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
  await send('Emulation.setDeviceMetricsOverride', { width: Math.max(1200, width), height, deviceScaleFactor: 1, mobile: false });
  const loaded = new Promise((res) => {
    const prev = ws.onmessage;
    ws.onmessage = (ev) => { prev(ev); const m = JSON.parse(ev.data); if (m.method === 'Page.loadEventFired') res(); };
  });
  await send('Page.navigate', { url: base + '/?freeze=1' });
  await Promise.race([loaded, sleep(15000)]);
  await sleep(1500);

  // 在页面里：换成测试剧本 → 编译 → 等素材 → 逐帧画进拼图 → 还原。全程把保存接口换成空操作。
  const page = `
    (async () => {
      const stub = () => Promise.resolve({ ok: true });
      MW.api.save = stub; MW.api.rgpjSave = stub;
      const oldDoc = MW.S.doc, oldTime = MW.S.time;
      const errors = [];
      const onErr = (e) => errors.push(String(e.message || e.error || e));
      window.addEventListener('error', onErr);
      // 默认先换成内置的示例工程（角色、背景都是现成的），拍出来的结果不依赖当前打开的是什么
      ${args.sample === 'false' ? '' : "MW.S.doc = (await (await fetch('/api/sample')).json()).doc;"}
      MW.S.doc.rgl = ${JSON.stringify(script)};
      await MW.compileNow();
      await new Promise((r) => setTimeout(r, ${waitMs}));
      const shots = ${JSON.stringify(shots)};
      const cols = ${cols}, cellW = ${cellW}, cellH = ${cellH}, pad = ${pad}, labelH = ${labelH};
      const sheet = document.createElement('canvas');
      sheet.width = cols * (cellW + pad) + pad; sheet.height = Math.ceil(shots.length / cols) * (cellH + labelH + pad) + pad;
      sheet.id = 'mwStageSheet';
      sheet.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#15171b';
      document.body.appendChild(sheet);
      const g = sheet.getContext('2d');
      g.fillStyle = '#15171b'; g.fillRect(0, 0, sheet.width, sheet.height);
      const src = document.getElementById('stageCanvas');
      const crop = ${JSON.stringify(crop)};               // [x, y, w, h]，null = 整个舞台
      const problems = [];
      for (const [i, [label, spec]] of shots.entries()) {
        // 按行指定的换算成帧：那句指令的起点 + 偏移
        const f = Array.isArray(spec) ? (MW.stmtOfLine(spec[1]) || { start: 0 }).start + spec[2] : spec;
        MW.seekFrame(f);
        MW.Stage.draw(f);
        // 画面里有视频的话，等它跳到位再拍
        if (await MW.Stage.settle()) MW.Stage.draw(f);
        const x = pad + (i % cols) * (cellW + pad), y = pad + Math.floor(i / cols) * (cellH + labelH + pad);
        try { if (crop) g.drawImage(src, crop[0], crop[1], crop[2], crop[3], x, y, cellW, cellH); else g.drawImage(src, x, y, cellW, cellH); } catch (e) { problems.push(label + ': ' + e.message); }
        g.fillStyle = '#e9e3d6'; g.font = '13px "PingFang SC","Microsoft YaHei",sans-serif'; g.textBaseline = 'middle';
        g.fillText(label, x, y + cellH + labelH / 2);
        const seg = MW.segAt(f);
        g.fillStyle = '#8a93a0'; g.textAlign = 'right';
        g.fillText(seg ? ('第' + seg.line + '行') : '—', x + cellW, y + cellH + labelH / 2);
        g.textAlign = 'left';
      }
      window.removeEventListener('error', onErr);
      const info = { cues: (MW.S.tl.cues || []).length, tracks: MW.S.tl.maxTrack, blocks: (MW.S.tl.blocks || []).length,
        total: MW.S.tl.totalFrames, errors: errors.slice(0, 5), problems, diag: (MW.S.diags && MW.S.diags.errors || []).slice(0, 5).map((e) => e.message) };
      ${args.keep ? '' : 'MW.S.doc = oldDoc; await MW.compileNow(); MW.seekFrame(oldTime);'}
      return info;
    })()`;
  const r = await send('Runtime.evaluate', { expression: page, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('页面脚本出错：' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
  console.log('编译结果：' + JSON.stringify(r.result.value));
  await sleep(300);
  const box = (await send('Runtime.evaluate', { returnByValue: true,
    expression: "(function(){var c=document.getElementById('mwStageSheet');var r=c.getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()" })).result.value;
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: box[0], y: box[1], width: box[2], height: box[3], scale: 1 } });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(args.out, Buffer.from(shot.data, 'base64'));
  console.log(`已截图：${path.resolve(args.out)}（${shots.length} 帧，${cols} 列）`);
} finally {
  try { ws && ws.close(); } catch (e) { /* ignore */ }
  try { edge.kill(); } catch (e) { /* ignore */ }
  await sleep(600);
  for (let i = 0; i < 5; i++) {
    try { rmSync(profile, { recursive: true, force: true }); break; } catch (e) { await sleep(400); }
  }
}
