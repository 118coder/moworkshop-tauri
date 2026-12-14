#!/usr/bin/env node
// 聊天窗真实画布验收：官方 film_memory 素材 + 自建右对齐头像窗。
// 直接调用本机服务与 Edge，不改工程，不依赖固定 8787 端口。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const edgePath = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
if (!edgePath) throw new Error('找不到 Microsoft Edge');

const args = Object.fromEntries(process.argv.slice(2).reduce((out, item, i, all) => {
  if (item.startsWith('--')) out.push([item.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
  return out;
}, []));
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const exe = path.resolve(args.exe || path.join(root, '.build-tmp/desk-sync/chat/target/debug/moworkshop.exe'));
const project = path.resolve(args.project || path.join(root, '内部测试/聊天窗-20261214/工程库/终端素材聊天窗.rgpj'));
const frontend = path.resolve(args.frontend || path.join(root, 'frontend'));
const output = path.resolve(args.out || path.join(root, '内部测试/聊天窗-20261214/验收输出/画布'));
mkdirSync(output, { recursive: true });

const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const projectDir = mkdtempSync(path.join(root, '.build-tmp/chat-window-projects-'));
const profile = mkdtempSync(path.join(root, '.ui-chat-profile-'));
const server = spawn(exe, ['serve', root, '--frontend', frontend, '--projects', projectDir, '--open', project, '--port', String(port)], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

let edge, ws, nextId = 1;
const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
function check(value, message) {
  if (!value) throw new Error(message);
}

try {
  let healthy = false;
  for (let i = 0; i < 80; i++) {
    if (server.exitCode != null) throw new Error('测试服务提前退出：' + serverLog);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok && (await r.json()).ok) { healthy = true; break; }
    } catch {}
    await sleep(150);
  }
  check(healthy, '测试服务没有就绪');

  const debugPort = port + 1;
  edge = spawn(edgePath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--disable-features=CalculateNativeWinOcclusion', `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`, '--window-size=1600,900', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });

  let target;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(150);
    try {
      const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = pages.find(x => x.type === 'page');
    } catch {}
  }
  check(target, 'Edge 调试端口没有就绪');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('Edge 调试通道失败')); });
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const job = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? job.reject(new Error(msg.error.message)) : job.resolve(msg.result);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  const loading = new Promise(resolve => {
    const prior = ws.onmessage;
    ws.onmessage = event => {
      prior(event);
      if (JSON.parse(event.data).method === 'Page.loadEventFired') resolve();
    };
  });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?freeze=1` });
  await Promise.race([loading, sleep(15000)]);
  await sleep(1400);

  const result = await send('Runtime.evaluate', {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async()=>{
      const check=(v,m)=>{if(!v)throw new Error(m)};
      const doc = (await (await fetch('/api/bootstrap')).json()).doc;
      const fileOf = name => {
        const line = doc.media.split(/\\r?\\n/).find(x => x.startsWith(name + ' = '));
        return line.match(/filepath='([^']+)'/)?.[1] || '';
      };
      const q = v => "'" + String(v).replace(/\\\\/g,'/').replace(/'/g,"\\\\'") + "'";
      const frame = fileOf('胶片');
      doc.media += '\\n右窗 = ChatWindow(filepath=' + q(frame) + ',sub_key=[\\'黄\\'],sub_Bubble=[$子气泡黄],sub_Anime=[$拍立得_骰子],sub_align=[\\'right\\'],pos=(0,0),sub_pos=(147,99),sub_end=(723,984),am_left=0,am_right=869,sub_distance=20,scale=1.0)';
      const lines = [
        '<bubble>:胶片("白#甲","左侧第一条")',
        '<bubble>:胶片("黄#乙","左侧第二条")',
        '<bubble>:胶片("红#丙","左侧第三条")',
        '<bubble>:胶片("蓝#丁","左侧第四条")',
        '<bubble>:胶片("绿#戊","左侧第五条")',
        '<bubble>:胶片("紫#己","左侧第六条")',
        '<bubble>:胶片("白#庚","左侧第七条")',
        '<bubble>:胶片("黄#滚动","滚动后出现"<run=9>)',
        '<bubble>:右窗("黄#右同伴","右侧第一条")',
        '<bubble>:右窗("黄#右同伴","右侧第二条")',
        '<bubble>:胶片',
        '<clear>:胶片',
        '<bubble>:胶片',
        '<bubble>:胶片("坏键#错误","不应出现")'
      ];
      doc.rgl = lines.join('\\n');
      MW.S.doc = doc;
      MW.emit('doc');
      await MW.compileNow();
      await new Promise(r => setTimeout(r, 1200));
      const rightAnimation = MW.S.tl.chatWindows.flatMap(x=>x.messages).find(x=>x.animation)?.animation || '';
      for(let i=0;i<40&&rightAnimation;i++){
        const rec=MW.Stage.compositeTools.getImage(rightAnimation);
        if(rec?.ready)break;
        await new Promise(r=>setTimeout(r,100));
      }
      const frameAt = n => MW.stmtOfLine(n).start;
      const canvas = document.getElementById('stageCanvas'), ctx = canvas.getContext('2d');
      const hash = () => {
        const d = ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let h=2166136261;
        for(let i=0;i<d.length;i+=97)h=Math.imul(h^d[i],16777619);
        return h>>>0;
      };
      const textsAt = f => {
        const proto=CanvasRenderingContext2D.prototype, old=proto.fillText, log=[];
        proto.fillText=function(v,x,y,...rest){
          const m=this.getTransform();
          log.push([String(v),m.a*x+m.c*y+m.e,m.b*x+m.d*y+m.f]);
          return old.call(this,v,x,y,...rest);
        };
        try{MW.Stage.draw(f)}finally{proto.fillText=old}
        return log;
      };
      const runStart=frameAt(8), afterRun=runStart+12;
      const beforeRun=textsAt(runStart+1);
      const duringLog=textsAt(runStart+2);
      const during= duringLog.map(x=>x[0]).join('');
      MW.Stage.draw(afterRun);
      const after=textsAt(afterRun);
      const afterText=after.map(x=>x[0]).join('');
      check(!during.includes('滚动后出现'),'run 动效前半段提前显示了新消息');
      check(afterText.includes('滚动后出现'),'run 动效结束后没有显示新消息');
      const oldY0=beforeRun.find(x=>x[0]==='七')?.[2],oldY1=duringLog.find(x=>x[0]==='七')?.[2];
      check(oldY0!=null&&oldY1!=null&&oldY1<oldY0,'run 动效前半段没有把旧消息向上滚动：'+oldY0+'/'+oldY1);

      MW.Stage.draw(afterRun);
      const direct=hash();
      for(let f=0;f<=afterRun;f++)MW.Stage.draw(f);
      const continuous=hash();
      check(direct===continuous,'直接跳帧与连续播放同帧像素不一致：'+direct+'/'+continuous);

      const bothFrame=frameAt(11);
      const both=textsAt(bothFrame);
      const all=both.map(x=>x[0]).join('');
      check(all.includes('滚动后出现')&&all.includes('右侧第二条'),'双窗同屏缺消息');
      const leftXs=both.filter(x=>x[0]==='左').map(x=>x[1]);
      const rightXs=both.filter(x=>x[0]==='右').map(x=>x[1]);
      check(leftXs.length&&rightXs.length&&Math.min(...leftXs)>800&&Math.max(...rightXs)<900,'左右窗坐标异常 '+JSON.stringify({leftXs,rightXs,all}));
      const proto=CanvasRenderingContext2D.prototype, oldDraw=proto.drawImage, images=[];
      proto.drawImage=function(img,...rest){if(img?.src)images.push(decodeURIComponent(img.src));return oldDraw.call(this,img,...rest)};
      try{MW.Stage.draw(bothFrame)}finally{proto.drawImage=oldDraw}
      check(rightAnimation&&images.some(src=>src.includes('拍立得_骰子')),'聊天窗头像没有实际绘制 '+JSON.stringify({rightAnimation,images}));

      const clearedFrame=frameAt(13);
      MW.Stage.draw(clearedFrame);
      const seg=MW.segAt(clearedFrame);
      const chats=seg.scene.bubbles.filter(b=>b.chatHistory!=null).map(b=>MW.S.tl.chatWindows[b.chatHistory]);
      const leftChat=chats.find(x=>x.window==='胶片'), rightChat=chats.find(x=>x.window==='右窗');
      check(leftChat&&leftChat.messages.length===0,'清空后左窗历史没清');
      check(rightChat&&rightChat.messages.length===2,'清空左窗误伤右窗');
      const warnings=(MW.S.diags?.warnings||[]).map(x=>x.code);
      check(warnings.includes('W_CHAT_KEY'),'无效子键没有 W_CHAT_KEY 诊断');

      const shots={};
      for(const [name,f] of [['left-history',afterRun],['two-windows',bothFrame],['left-cleared',clearedFrame]]){
        MW.Stage.draw(f);
        shots[name]=canvas.toDataURL('image/png').split(',')[1];
      }
      await MW.setMode('normal');
      await new Promise(r=>setTimeout(r,250));
      MWEcho.reload();
      await new Promise(r=>setTimeout(r,250));
      MWEcho.open({id:'char-主持人',kind:'char',name:'主持人'});
      await new Promise(r=>setTimeout(r,250));
      const bubbleOptions=[...document.querySelectorAll('#echoNormal select[data-set="Bubble"] option')].map(x=>x.value);
      check(bubbleOptions.includes('胶片:白')&&bubbleOptions.includes('胶片:红'),'普通模式角色下拉没有聊天窗子键：'+JSON.stringify(bubbleOptions));
      return {ok:true,direct,continuous,total:MW.S.tl.totalFrames,chats:MW.S.tl.chatWindows.length,warnings,rightAnimation,bubbleOptions,shots};
    })()`
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  const value = result.result.value;
  check(value?.ok, '页面验收没有返回成功');
  for (const [name, data] of Object.entries(value.shots)) writeFileSync(path.join(output, name + '.png'), Buffer.from(data, 'base64'));
  console.log(JSON.stringify({ok:true,total:value.total,chats:value.chats,direct:value.direct,continuous:value.continuous,warnings:value.warnings,rightAnimation:value.rightAnimation,bubbleOptions:value.bubbleOptions,screenshots:Object.keys(value.shots).map(n=>path.join(output,n+'.png'))}, null, 2));
} finally {
  try { ws?.close(); } catch {}
  try { edge?.kill(); } catch {}
  try { server.kill(); } catch {}
  await sleep(500);
  for (const dir of [profile, projectDir]) {
    for (let i=0;i<5;i++) {
      try { rmSync(dir,{recursive:true,force:true}); break; } catch { await sleep(250); }
    }
  }
}
