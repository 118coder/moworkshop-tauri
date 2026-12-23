/* Layer: feature (dialogs · import)
 * Responsibility: 导入弹窗（回声三件套 / 聊天日志 / xlsx 角色表 / 打开工程切换），提交前走既有导入与覆盖事务。
 * Depends on: window.MW（api / CommandZh / S / mark / cloneLineOverrideTo / toast），MW.Dialogs.storyFormats/openSmart，ctx.open/close/openRgpj。
 * Exposes: MW.Features.Dialogs.createImport(ctx) -> { openImport }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createImport(ctx) {
    const MW = ctx.MW;
    const { open, close, openRgpj } = ctx;

    /* ---------------- 导入 ---------------- */
    function openImport() {
      open({
        title: '导入素材与剧本', eyebrow: 'Import', size: 'wide',
        sub: '回声工坊三件套、聊天日志，或直接打开摸工坊 / 回声工坊工程。',
        body: `<div class="import-source">
          <button class="choice-card active" data-src="echo"><div class="ci"><svg><use href="#i-import"/></svg></div><div class="cn">回声工坊三件套</div><div class="cd">剧本 .rgl + 媒体定义 + 角色表</div></button>
          <button class="choice-card" data-src="log"><div class="ci"><svg><use href="#i-note"/></svg></div><div class="cn">聊天日志</div><div class="cd">QQ / 海豹骰 → 台词</div></button>
          <button class="choice-card" data-src="rgpj"><div class="ci"><svg><use href="#i-folder"/></svg></div><div class="cn">.emprojects / .rgpj 工程</div><div class="cd">两种工程自动识别打开</div></button>
        </div>
        <div class="import-pane active" data-pane="echo">
          <div class="form-grid">
            <div class="field"><label>剧本 .rgl</label><textarea class="textarea mono" id="impRgl" placeholder="粘贴中文指令或原始剧本，也可拖文件进来" style="min-height:110px"></textarea></div>
            <div class="field"><label>媒体定义 .txt</label><textarea class="textarea mono" id="impMedia" placeholder="粘贴媒体定义（可留空）" style="min-height:110px"></textarea></div>
            <div class="field"><label>角色表 .tsv <button class="btn tiny ghost" id="impXlsxBtn" style="float:right" title="从 Excel .xlsx 读取角色表">导入 xlsx</button></label><textarea class="textarea mono" id="impChars" placeholder="粘贴角色表，或点右上「导入 xlsx」（可留空）" style="min-height:110px"></textarea><input type="file" id="impXlsxFile" accept=".xlsx" hidden></div>
            <div class="field"><label>应用方式</label><div class="merge-opt"><button class="chip active" data-merge="replace">替换当前</button><button class="chip" data-merge="append">合并</button></div>
              <div class="form-note">合并时媒体与角色按名字去重，剧本追加到末尾。</div></div>
          </div>
          <div class="dropzone" id="impDrop"><svg><use href="#i-upload"/></svg>把 .rgl / .txt / .tsv / .xlsx 拖到这里，自动分栏</div>
          <div class="preview-box"><div class="ph"><span>解析预览</span><span id="impStat">等待输入</span></div><pre id="impPre">粘贴或拖入文件后，这里会显示行数、角色数与问题。</pre></div>
          <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="impCheck">先检查</button><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="impApply">应用</button></div></div>
        </div>
        <div class="import-pane" data-pane="log">
          <div class="field"><label>聊天记录</label><textarea class="textarea mono" id="logText" placeholder="把 QQ 导出、QQ 频道、复制文本或海豹骰日志粘进来" style="min-height:160px"></textarea></div>
          <div class="field" style="margin-top:8px"><label>格式</label><select class="select" id="logFmt">${MW.Dialogs.storyFormats}</select></div>
          <div class="preview-box"><div class="ph"><span>转成台词</span><span id="logStat">等待输入</span></div><pre id="logPre">识别后显示发言人数与转换结果。</pre></div>
          <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="logCheck">识别</button><button class="btn" id="logSmart">分集建新工程</button><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="logApply">应用</button></div></div>
        </div>
        <div class="import-pane dlg-import-pane-center" data-pane="rgpj">
          <div class="ci dlg-import-icon"><svg><use href="#i-folder"/></svg></div>
          <div class="dlg-import-desc">直接读取完整工程，保留媒体、角色、剧集</div>
          <button class="btn primary" id="impOpenRgpj" style="margin-top:14px">打开工程文件</button>
        </div>`,
        mount(box) {
          let src = 'echo', merge = 'replace';
          box.querySelectorAll('.import-source [data-src]').forEach((b) => b.onclick = () => {
            src = b.dataset.src;
            box.querySelectorAll('.import-source .choice-card').forEach((x) => x.classList.toggle('active', x === b));
            box.querySelectorAll('.import-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === src));
            if (src === 'rgpj') setTimeout(() => { close(); openRgpj(); }, 10);
          });
          box.querySelectorAll('[data-merge]').forEach((b) => b.onclick = () => {
            merge = b.dataset.merge;
            box.querySelectorAll('[data-merge]').forEach((x) => x.classList.toggle('active', x === b));
          });
          box.querySelector('#impOpenRgpj').onclick = () => { close(); openRgpj(); };
          const fileTo = (f) => {
            const ext = f.name.split('.').pop().toLowerCase();
            if (ext === 'xlsx') return loadXlsx(f);
            const r = new FileReader();
            r.onload = () => {
              if (ext === 'rgl') box.querySelector('#impRgl').value = r.result;
              else if (ext === 'tsv' || ext === 'csv') box.querySelector('#impChars').value = r.result;
              else box.querySelector('#impMedia').value = r.result;
              check();
            };
            r.readAsText(f, 'utf-8');
          };
          // xlsx 角色表：读成 base64 交给服务端解析成九列 TSV
          const xlsxFile = box.querySelector('#impXlsxFile');
          box.querySelector('#impXlsxBtn').onclick = () => xlsxFile.click();
          xlsxFile.onchange = () => loadXlsx(xlsxFile.files?.[0]);
          async function loadXlsx(f) {
            if (!f) return;
            box.querySelector('#impStat').textContent = '正在读取 xlsx…';
            try {
              const buf = await f.arrayBuffer();
              let bin = ''; const u8 = new Uint8Array(buf);
              for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
              const b64 = btoa(bin);
              const r = await MW.api.importXlsx(b64);
              box.querySelector('#impChars').value = r.chars || '';
              box.querySelector('#impStat').textContent = `${r.charRows} 角色（来自 ${f.name}）`;
              box.querySelector('#impPre').textContent = `角色：${(r.charNames || []).join('、') || '无'}\n\n${(r.chars || '').split('\n').slice(0, 8).join('\n')}`;
              MW.toast(`已读入 ${r.charRows} 个角色`, 'ok');
            } catch (e) {
              box.querySelector('#impStat').textContent = 'xlsx 读取失败';
              box.querySelector('#impPre').textContent = e.message || String(e);
            }
            xlsxFile.value = '';
          }
          const drop = box.querySelector('#impDrop');
          drop.onclick = () => {
            const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
            inp.accept = '.rgl,.txt,.tsv,.csv,.xlsx';
            inp.onchange = () => [...inp.files].forEach(fileTo);
            inp.click();
          };
          drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('drag'); };
          drop.ondragleave = () => drop.classList.remove('drag');
          drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('drag'); [...e.dataTransfer.files].forEach(fileTo); };

          async function check() {
            const rgl = MW.CommandZh.readScript(box.querySelector('#impRgl').value), media = box.querySelector('#impMedia').value, chars = box.querySelector('#impChars').value;
            if (!rgl.trim() && !media.trim() && !chars.trim()) return;
            box.querySelector('#impStat').textContent = '检查中…';
            try {
              const r = await MW.api.importEcho({ rgl, media, chars });
              box.querySelector('#impStat').textContent = `${r.scriptLines} 行 · ${r.charRows} 角色 · ${(r.errors || []).length} 错误${r.restored ? ` · 自动还原 ${r.restored} 行扩展` : ''}`;
              box.querySelector('#impPre').textContent = [
                r.restored ? `摸工坊扩展：${r.restored} 行「# [摸工坊扩展] …」会自动还原成演出指令` : '',
                `媒体：${r.mediaCount} 个（${(r.mediaTypes || []).join('、') || '无'}）`,
                `角色：${(r.charNames || []).join('、') || '无'}`,
                `剧本：${r.scriptLines} 行`,
                ...(r.errors || []).slice(0, 6).map((e) => `错误 第${e.line || '?'}行 ${e.message}`),
                ...(r.warnings || []).slice(0, 6).map((e) => `提醒 第${e.line || '?'}行 ${e.message}`),
              ].join('\n');
            } catch (e) { box.querySelector('#impPre').textContent = e.message; }
          }
          box.querySelector('#impCheck').onclick = check;
          box.querySelector('#impApply').onclick = async () => {
            const rgl = MW.CommandZh.readScript(box.querySelector('#impRgl').value);
            if (!rgl.trim()) return MW.toast('至少要有剧本', 'warn');
            const media = box.querySelector('#impMedia').value, chars = box.querySelector('#impChars').value;
            // 回声工坊剧本里被标成「# [摸工坊扩展] …」的行先还原成真正的演出指令，再写进工程
            let useRgl = rgl, restored = 0, settings=null;
            try {
              const rr = await MW.api.importEcho({ rgl, media: '', chars: '' });
              if (rr && typeof rr.rgl === 'string') useRgl = rr.rgl;
              restored = Number(rr && rr.restored) || 0;settings=rr?.lineSettings;
            } catch (e) { return MW.toast(e.message,'warn',6000); }
            MW.mark('导入剧本');
            if (merge === 'replace') {
              MW.S.doc.rgl = useRgl;
              MW.S.doc.overrides.lines = settings?.lines||{};
              MW.S.doc.overrides.lineConflicts = settings?.lineConflicts||[];
              MW.S.selection.line=1; MW.S.time=0;
              if (media.trim()) MW.S.doc.media = media;
              if (chars.trim()) MW.S.doc.chars = chars;
            } else {
              const old = MW.S.doc.rgl.trimEnd();
              const offset=old ? old.split('\n').length : 0;
              useRgl=useRgl.replace(/^(\s*#\s*(?:mw-pos|机位):)(\d+)/gm,(_,prefix,n)=>prefix+(Number(n)+offset));
              MW.S.doc.rgl = old ? old + '\n' + useRgl : useRgl;
              for(const [n,ov] of Object.entries(settings?.lines||{}))MW.cloneLineOverrideTo(offset+Number(n),ov);
              for(const c of settings?.lineConflicts||[]){
                const id=crypto.randomUUID();
                (MW.S.doc.overrides.lineConflicts??=[]).push({...c,id,sourceLine:offset+c.sourceLine,overrideData:{...c.overrideData,id}});
              }
              if (media.trim()) MW.S.doc.media = mergeText(MW.S.doc.media, media, /^([^\s=]+)\s*=/);
              if (chars.trim()) MW.S.doc.chars = mergeText(MW.S.doc.chars, chars, null);
            }
            MW.S.ui.dirty = true;
            close();
            await MW.compileNow();
            MW.emit('doc');
            MW.toast(restored ? `已导入 · 自动还原了 ${restored} 行摸工坊扩展指令` : '已导入', 'ok', restored ? 3000 : 2600);
          };
          const logInput=box.querySelector('#logText'),fmt=box.querySelector('#logFmt');
          let logDoc=null,seq=0;
          logInput.oninput=fmt.onchange=()=>{seq++;logDoc=null;box.querySelector('#logStat').textContent='等待识别';box.querySelector('#logPre').textContent='内容已改变，请重新识别';};
          box.querySelector('#logSmart').onclick=()=>MW.Dialogs.openSmart(logInput.value,fmt.value);
          box.querySelector('#logCheck').onclick = async () => {
            const token=++seq;logDoc=null;
            const text = box.querySelector('#logText').value;
            if (!text.trim()) return;
            try {
              const r = await MW.api.importLog(text, fmt.value);
              if(token!==seq||!logInput.isConnected)return;
              box.querySelector('#logStat').textContent = `${r.lines} 条 · ${r.speakers.length} 人`;
              box.querySelector('#logPre').textContent = `${(r.warnings||[]).join('\n')}\n说话人：${r.speakers.join('、')}\n\n${r.rgl.slice(0, 600)}${r.rgl.length > 600 ? '\n…' : ''}`;
              logDoc = r;
            } catch (e) { if(token===seq&&logInput.isConnected)box.querySelector('#logPre').textContent = e.message; }
          };
          box.querySelector('#logApply').onclick = async () => {
            if (!logDoc) return MW.toast('先点「识别」', 'warn');
            const r = logDoc;
            MW.mark('导入聊天日志');
            MW.S.doc.rgl = r.rgl;
            if (r.chars) MW.S.doc.chars = r.chars;
            MW.S.ui.dirty = true;
            close();
            await MW.compileNow();
            MW.emit('doc');
            MW.toast(`已导入 ${r.lines} 条发言`);
          };
        },
      });
    }

    function mergeText(base, add, keyRe) {
      if (!keyRe) return base.trimEnd() + '\n' + add;
      const seen = new Set();
      base.split('\n').forEach((l) => { const m = l.match(keyRe); if (m) seen.add(m[1]); });
      const extra = add.split('\n').filter((l) => { const m = l.match(keyRe); return m && !seen.has(m[1]) && !l.trim().startsWith('#'); });
      return base.trimEnd() + '\n' + extra.join('\n');
    }

    return { openImport };
  }

  MW.Features.Dialogs.createImport = createImport;
})();
