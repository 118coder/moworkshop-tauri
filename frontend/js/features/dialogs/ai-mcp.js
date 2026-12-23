/* Layer: feature (dialogs · ai-mcp)
 * Responsibility: AI 助手对话面板（在线模型 / 离线规则、Diff 补丁应用）与 MCP 工具台（tools/list、tools/call、配置复制）。
 * Depends on: window.MW（api / S / native / toast / CommandZh），window.MWAIRemote，ctx.open/close/applyRgl/openSettings/copyText。
 * Exposes: MW.Features.Dialogs.createAIMcp(ctx) -> { openAI, openMCP }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createAIMcp(ctx) {
    const MW = ctx.MW;
    const { esc } = MW;
    const { open, close, applyRgl, openSettings, copyText } = ctx;
    let aiHistory = [];
    let mcpState = { tools: [], selected: null, response: '' };

    /* ---------------- AI ---------------- */
    if (MW.on) MW.on('project', () => { aiHistory = []; });
    function openAI() {
      if (!aiHistory.length) aiHistory = [{ role: 'bot', text: '我是摸工坊的助手。可以直接帮你润色台词、续写剧情、加天气/镜头/眨眼、补音效、修复报错或检查问题。\n\n所有改动会先给你看 Diff 补丁，点「应用」才写入（随时 Ctrl+Z 撤销）。也可点右上角「MCP 工具」接入外部 AI。' }];
      open({
        title: 'AI 助手', eyebrow: 'AI & MCP', size: 'wide', noPad: true,
        body: `<div class="ai-wrap">
          <div class="ai-top"><div class="ai-orb"><svg><use href="#i-sparkle"/></svg></div><div><div class="who">摸工坊 · 编剧助理</div><div class="st">${window.MWAIRemote && MWAIRemote.enabled() ? '在线模型 · ' + esc(MWAIRemote.get().model) : '离线规则模式 · 通过 /api/assistant'}</div></div>
            <button class="btn small ghost" data-ai-clear style="margin-left:auto" title="清空当前对话记录">清空</button>
            <button class="btn small ghost" data-ai-mcp title="打开 MCP 工具台，供外部 AI 或本地调试调用">MCP 工具</button>
            <button class="btn small ghost" data-ai-setup>接口</button>
            <span class="badge soft">可撤销</span></div>
          <div class="ai-chat" id="aiChat">${renderAIMessages()}</div>
          <div class="ai-sugg">${['润色选中句', '续写 3 句对白', '这里加暴雨', '镜头推近', '修复当前报错', '检查有没有问题'].map((s) => `<button data-ask="${s}">${s}</button>`).join('')}</div>
          <div class="ai-input"><input class="input" id="aiInput" placeholder="直接说你想写什么、改哪句或加什么演出…" autocomplete="off"><button class="send" id="aiSend" aria-label="发送"><svg><use href="#i-send"/></svg></button></div>
        </div>`,
        mount(box) {
          const chat = box.querySelector('#aiChat');
          const sendBtn = box.querySelector('#aiSend');
          const inputEl = box.querySelector('#aiInput');
          const suggBtns = Array.from(box.querySelectorAll('[data-ask]'));
          let sending = false;
          const setBusy = (on) => {
            sending = on;
            if (sendBtn) sendBtn.disabled = on;
            suggBtns.forEach((b) => { b.disabled = on; });
          };
          const scroll = () => { chat.scrollTop = chat.scrollHeight; };
          scroll();
          // 事件委托处理 [data-apply]，避免出错或重绘后应用按钮失效
          chat.addEventListener('click', async (ev) => {
            const b = ev.target.closest('[data-apply]');
            if (!b) return;
            const m = aiHistory[Number(b.dataset.apply)];
            if (!m || !m.patch) return;
            if (m.patch.docRef && (m.patch.docRef !== MW.S.doc || m.patch.baseRgl !== MW.S.doc?.rgl)) {
              const ok = await MW.native.confirm('当前剧本自该补丁生成后已发生变化，仍要用此补丁覆盖吗？', '补丁已过期');
              if (!ok) return;
            }
            close();
            await applyRgl(m.patch.rgl, 'AI 修改');
            MW.toast('AI 的修改已应用');
          });
          const send = async (text) => {
            if (sending) return;
            text = (text || inputEl.value).trim();
            if (!text) return;
            const docRef = MW.S.doc;
            const baseRgl = docRef?.rgl;
            inputEl.value = '';
            setBusy(true);
            aiHistory.push({ role: 'user', text });
            chat.innerHTML = renderAIMessages();
            chat.insertAdjacentHTML('beforeend', `<div class="msg bot" id="aiTyping"><div class="avatar">AI</div><div class="bubble"><span class="typing"><i></i><i></i><i></i></span></div></div>`);
            scroll();
            try {
              let r;
              if (window.MWAIRemote && MWAIRemote.enabled()) {
                try {
                  const rr = await MWAIRemote.chat(text, docRef, MW.S.selection.line);
                  const newRgl = MWAIRemote.applyEditsToRgl(baseRgl, rr.edits, MW.S.selection.line);
                  const diffText = MWAIRemote.formatEditsDiff ? MWAIRemote.formatEditsDiff(baseRgl, rr.edits, MW.S.selection.line) : '';
                  r = {
                    reply: rr.reply,
                    patch: (rr.edits && rr.edits.length) ? { rgl: newRgl, diff: diffText, editCount: rr.edits.length, docRef, baseRgl } : null,
                    actions: ['在线模型 ' + rr.model, (rr.edits && rr.edits.length) ? `${rr.edits.length} 处改动` : '无改动'],
                  };
                } catch (eRemote) {
                  const reason = String((eRemote && eRemote.message) || eRemote || '未知错误');
                  r = await MW.api.assistant(text, docRef, MW.S.selection.line);
                  r.reply = `（在线模型失败：${reason}，以下为本地规则回复）\n\n` + (r.reply || '');
                  r.actions = (r.actions || []).concat(['在线模型失败：' + reason]);
                  if (r.patch) { r.patch.docRef = docRef; r.patch.baseRgl = baseRgl; }
                }
              } else {
                r = await MW.api.assistant(text, docRef, MW.S.selection.line);
                if (r.patch) { r.patch.docRef = docRef; r.patch.baseRgl = baseRgl; }
              }
              if (MW.S.doc !== docRef) return;
              aiHistory.push({ role: 'bot', text: r.reply, patch: r.patch, actions: r.actions });
              chat.innerHTML = renderAIMessages();
              scroll();
            } catch (e) {
              aiHistory.push({ role: 'bot', text: '失败了：' + e.message });
              chat.innerHTML = renderAIMessages(); scroll();
            } finally {
              setBusy(false);
            }
          };
          sendBtn.onclick = () => send();
          inputEl.addEventListener('keydown', (e) => { if (!e.isComposing && e.keyCode !== 229 && e.key === 'Enter') send(); });
          suggBtns.forEach((b) => b.onclick = () => send(b.dataset.ask));
          const clrBtn = box.querySelector('[data-ai-clear]');
          if (clrBtn) clrBtn.onclick = () => {
            aiHistory = [{ role: 'bot', text: '已清空对话。你可以继续让我润色、续写、加演出或检查问题。' }];
            chat.innerHTML = renderAIMessages();
          };
          const mcpBtn = box.querySelector('[data-ai-mcp]');
          if (mcpBtn) mcpBtn.onclick = () => { close(); openMCP(); };
          const setup = box.querySelector('[data-ai-setup]');
          if (setup) setup.onclick = () => { close(); openSettings('ai'); };
        },
      });
    }
    function renderAIMessages() {
      return aiHistory.map((m, i) => m.role === 'user'
        ? `<div class="msg user"><div class="avatar">你</div><div><div class="bubble">${esc(m.text)}</div></div></div>`
        : `<div class="msg bot"><div class="avatar">AI</div><div><div class="bubble">${esc(m.text)}</div>
            ${m.patch ? `<div class="patch-card"><div class="pc-head"><svg><use href="#i-code"/></svg>${m.patch.editCount ? `${m.patch.editCount} 处改动` : `将写入 ${m.patch.rgl.split('\n').length} 行剧本`}</div>
              <pre>${esc(m.patch.diff || MW.CommandZh.showScript(m.patch.rgl.split('\n').slice(0, 8).join('\n')))}${!m.patch.diff && m.patch.rgl.split('\n').length > 8 ? '\n…' : ''}</pre>
              <div class="pc-actions"><button class="btn small ghost" data-apply="${i}">应用</button></div></div>` : ''}
            ${m.actions && m.actions.length ? `<div class="meta">${m.actions.map((a) => esc(a)).join(' · ')}</div>` : ''}</div></div>`).join('');
    }

    /* ---------------- MCP ---------------- */
    function openMCP() {
      open({
        title: 'MCP 工具台', eyebrow: 'Model Context Protocol', size: 'xwide', noPad: true,
        body: `<div class="mcp-wrap">
          <div class="mcp-top"><div class="mcp-url"><span class="proto">MCP</span><code>${location.origin || 'http://127.0.0.1:8787'}/api/mcp</code><button class="icon-btn" id="mcpCopy" title="复制配置"><svg><use href="#i-copy"/></svg></button></div>
            <button class="btn small ghost" id="mcpInit">initialize</button><button class="btn small ghost" id="mcpList">tools/list</button></div>
          <div class="mcp-body">
            <div class="mcp-tools" id="mcpTools"><div class="empty">正在读取工具…</div></div>
            <div class="mcp-console">
              <div class="mcp-req"><textarea class="textarea mono" id="mcpReq" spellcheck="false">{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list"
  }</textarea>
                <div class="row gap-6" style="margin-top:6px"><button class="btn small primary" id="mcpRun">发送请求</button><span class="tiny">操作编译快照，不改桌面稿件。保存副本、生成配音会写入文件。</span></div></div>
              <pre class="mcp-res" id="mcpRes">// 响应会显示在这里</pre>
            </div>
          </div>
          <div class="mcp-config"><span>stdio 桥</span><code>moworkshop mcp --url ${location.origin || 'http://127.0.0.1:8787'}</code></div>
        </div>`,
        mount(box) {
          const toolsEl = box.querySelector('#mcpTools'), resEl = box.querySelector('#mcpRes'), reqEl = box.querySelector('#mcpReq');
          const run = async (payload) => {
            resEl.textContent = '请求中…';
            try {
              const r = await MW.api.mcp(payload,60000);
              resEl.textContent = JSON.stringify(r, null, 2);
              return r;
            } catch (e) { resEl.textContent = '错误：' + e.message; }
          };
          const loadTools = async () => {
            const r = await run({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
            const tools = (r && r.result && r.result.tools) || [];
            mcpState.tools = tools;
            toolsEl.innerHTML = tools.map((t, i) => `<div class="mcp-tool ${i === 0 ? 'active' : ''}" data-tool="${esc(t.name)}">
              <div class="tn"><span class="dot"></span>${esc(t.name)}</div><div class="td">${esc(t.description || '')}</div></div>`).join('') || '<div class="empty">没有工具</div>';
            toolsEl.querySelectorAll('[data-tool]').forEach((el) => el.onclick = () => {
              toolsEl.querySelectorAll('.mcp-tool').forEach((x) => x.classList.toggle('active', x === el));
              const t = tools.find((x) => x.name === el.dataset.tool);
              const props = (t && t.inputSchema && t.inputSchema.properties) || {};
              const reqKeys = Array.isArray(t?.inputSchema?.required) ? t.inputSchema.required : [];
              const args = {};
              for (const k of reqKeys) { const p = props[k] || {}; args[k] = p.examples?.[0] ?? p.enum?.[0] ?? (p.type === 'integer' ? p.minimum ?? 1 : p.type === 'object' ? (k === 'doc' ? { rgl: '' } : {}) : ''); }
              resEl.textContent = JSON.stringify(t, null, 2);
              reqEl.value = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: t.name, arguments: args } }, null, 2);
            });
          };
          loadTools();
          box.querySelector('#mcpInit').onclick = () => { reqEl.value = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null, 2); run(JSON.parse(reqEl.value)); };
          box.querySelector('#mcpList').onclick = () => { reqEl.value = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, null, 2); loadTools(); };
          box.querySelector('#mcpRun').onclick = () => {
            try { run(JSON.parse(reqEl.value)); } catch (e) { resEl.textContent = 'JSON 不合法：' + e.message; }
          };
          box.querySelector('#mcpCopy').onclick = () => {
            const cfg = JSON.stringify({ mcpServers: { moworkshop: { command: 'moworkshop', args: ['mcp', '--url', location.origin || 'http://127.0.0.1:8787'] } } }, null, 2);
            copyText(cfg).then(() => MW.toast('MCP 配置已复制')).catch(() => MW.toast('复制失败，请手动复制', 'warn'));
          };
        },
      });
    }

    return { openAI, openMCP };
  }

  MW.Features.Dialogs.createAIMcp = createAIMcp;
})();
