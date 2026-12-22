/* ============================================================
   摸工坊 · 可配置 AI 接口
   ------------------------------------------------------------
   - 用户可在「设置 → AI 接口」填入 Base URL / API 格式 / API Key / 模型
   - 支持：Chat Completions、Anthropic Messages、Responses、
     Google Interactions、Google generateContent
   - 浏览器不直连第三方接口（常被 CORS 拦截），统一走本机 /api/ai/*
     代理；Key 只存在本机 localStorage，随请求经过本机，不写日志
   - 「识别模型」从当前接口读取可用模型列表，供直接选择
   - 让模型返回 {reply, edits:[{afterLine,text}]}，前端转成剧本补丁
   - 未配置或调用失败时，调用方自动回退到本地 /api/assistant
   ============================================================ */
(function () {
  'use strict';
  const KEY = 'mw.ai';
  const FORMATS = [
    { id: 'anthropic', label: 'Anthropic Messages (/v1/messages)' },
    { id: 'chat', label: 'Chat Completions (/chat/completions)' },
    { id: 'responses', label: 'Responses (/responses)' },
    { id: 'google-interactions', label: 'Google Interactions (/interactions)' },
    { id: 'google-generate', label: 'Google generateContent (/models/{model}:streamGenerateContent)' },
  ];
  const DEFAULTS = {
    baseUrl: 'https://api.openai.com/v1',
    apiFormat: 'chat',
    model: 'gpt-4o-mini',
    apiKey: '',
    enabled: true,
    models: [],
  };

  function normFormat(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    return FORMATS.some((f) => f.id === s) ? s : 'chat';
  }
  function normCfg(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const c = Object.assign({}, DEFAULTS, src);
    c.baseUrl = String(c.baseUrl == null ? '' : c.baseUrl).trim();
    c.apiFormat = normFormat(c.apiFormat);
    c.model = String(c.model == null ? '' : c.model).trim();
    c.apiKey = String(c.apiKey == null ? '' : c.apiKey);
    c.enabled = c.enabled !== false;
    c.models = Array.isArray(c.models) ? c.models.filter((m) => m && typeof m.id === 'string') : [];
    return c;
  }
  function get() {
    try { return normCfg(JSON.parse(localStorage.getItem(KEY) || '{}')); }
    catch (e) { return normCfg({}); }
  }
  function save(cfg) {
    const next = normCfg(Object.assign(get(), cfg || {}));
    try { localStorage.setItem(KEY, JSON.stringify(next)); }
    catch (e) { window.MW?.toast?.('AI 接口配置未能写入本地存储：' + (e?.message || e), 'warn', 4200); }
    return next;
  }
  function enabled() {
    const c = get();
    return c.enabled !== false && !!(c.apiKey && c.baseUrl && c.model);
  }
  function formatLabel(id) {
    const f = FORMATS.find((x) => x.id === normFormat(id));
    return f ? f.label : FORMATS[1].label;
  }

  const SYSTEM = `你是「摸工坊」的智能编剧与演出助理，帮用户直接修改跑团 Replay 剧本（回声工坊语法）。
常用语法示例：
[角色.差分]:台词
<background>:背景名
<animation>:立绘名
<bubble>:气泡名
<BGM>:音乐名
{音效名}
<fx:weather.rain>:amount=(1,1)
<fx:camera.push>:time=(0,30),amount=(1.12,1.12)
<fx:fx.vignette>:amount=(0.45,0.45)
<fx:curtain.blink>:time=(0,8),hold=6
<wait>:60
#s 章节名
#注释

规则：
1) 只输出一个 JSON 对象，不要额外文字、不要 Markdown 代码块。
2) 结构：{"reply":"给用户看的简短中文说明","edits":[...]}
3) edits 每项支持三种操作：
   - 插入：{"op":"insert","afterLine":行号,"text":"要插入的内容（可含\\n多行）"}
   - 替换/润色：{"op":"replace","startLine":起始行号,"endLine":结束行号,"text":"替换后的内容（可含\\n多行）"}
   - 删除：{"op":"delete","startLine":起始行号,"endLine":结束行号}
   （省略 op 时默认为 insert。）
4) 优先使用上下文提供的真实角色名、背景、气泡、音乐、音效名，不要编造不存在的素材名。
5) 只做最小必要改动，不要无关重写整段剧本；如果只是回答或检查问题，edits 留空数组。`;

  async function apiPost(route, body, opts = {}) {
    const timeoutMs = Number(opts.timeoutMs) || (route === 'ai/chat' ? 60000 : 20000);
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const onAbort = () => ctrl?.abort(opts.signal?.reason);
    if (opts.signal && ctrl) {
      if (opts.signal.aborted) ctrl.abort(opts.signal.reason);
      else opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    let timedOut = false;
    const timer = ctrl ? setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs) : null;
    let res;
    try {
      res = await fetch('/api/' + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined,
      });
    } catch (e) {
      if (timedOut) throw new Error(`AI 请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒），请检查网络或切换模型`);
      if (e && e.name === 'AbortError') throw new Error('已取消 AI 请求');
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
      if (opts.signal && ctrl) opts.signal.removeEventListener('abort', onAbort);
    }
    const raw = await res.text();
    let json = null;
    try { json = JSON.parse(raw); } catch (e) {}
    if (!res.ok || !json || json.ok === false) {
      const msg = (json && ((json.error && json.error.message) || json.message)) || raw.slice(0, 220) || ('本机 AI 代理返回 ' + res.status);
      throw new Error(msg);
    }
    return json;
  }

  async function fetchModels() {
    const c = get();
    if (!c.baseUrl) throw new Error('请先填写 Base URL');
    if (!c.apiKey) throw new Error('请先填写 API Key');
    const j = await apiPost('ai/models', {
      baseUrl: c.baseUrl,
      apiFormat: c.apiFormat,
      apiKey: c.apiKey,
    });
    const models = Array.isArray(j.models) ? j.models.filter((m) => m && m.id).map((m) => {
      const o = { id: String(m.id) };
      if (m.name) o.name = String(m.name);
      if (Number.isFinite(Number(m.context)) && Number(m.context) > 0) o.context = Number(m.context);
      if (m.vision) o.vision = true;
      return o;
    }) : [];
    save({ models });
    return models;
  }

  function buildProjectSnapshot(doc) {
    const parts = [];
    const chars = String((doc && doc.chars) || '').split('\n').slice(1)
      .map((row) => row.split('\t'))
      .filter((cols) => cols[0] && cols[0].trim())
      .map((cols) => `${cols[0].trim()}${cols[1] && cols[1].trim() && cols[1].trim() !== 'default' ? '.' + cols[1].trim() : ''}`);
    const uniqChars = [...new Set(chars)].slice(0, 40);
    if (uniqChars.length) parts.push(`角色/差分：${uniqChars.join('、')}`);
    const mbt = (window.MW && window.MW.S && window.MW.S.summary && window.MW.S.summary.mediaByType) || {};
    for (const [k, label] of [['Background', '背景'], ['Bubble', '气泡'], ['BGM', 'BGM'], ['Audio', '音效'], ['Animation', '立绘']]) {
      const list = Array.isArray(mbt[k]) ? mbt[k].slice(0, 24) : [];
      if (list.length) parts.push(`${label}：${list.join('、')}`);
    }
    const errs = (window.MW && window.MW.S && window.MW.S.diags && window.MW.S.diags.errors) || [];
    if (errs.length) {
      parts.push('当前报错：' + errs.slice(0, 6).map((e) => `L${e.line || '?'} ${e.message || e.code || ''}`).join('；'));
    }
    return parts.join('\n');
  }

  async function chat(userText, doc, line) {
    const c = get();
    if (!c.apiKey) throw new Error('还没有配置 AI 接口（设置 → AI 接口）');
    const all = (doc && doc.rgl ? doc.rgl : '').split('\n');
    const anchor = Math.max(1, Number(line) || 1);
    const from = Math.max(0, anchor - 20);
    const to = Math.min(all.length, anchor + 30);
    const ctx = all.slice(from, to).map((t, i) => `${from + i + 1}: ${t}`).join('\n');
    const snap = buildProjectSnapshot(doc);

    const j = await apiPost('ai/chat', {
      baseUrl: c.baseUrl,
      apiFormat: c.apiFormat,
      apiKey: c.apiKey,
      model: c.model,
      system: SYSTEM,
      prompt: `${snap ? snap + '\n\n' : ''}工程共 ${all.length} 行，当前选中第 ${anchor} 行。\n上下文（行号: 内容）：\n${ctx}\n\n用户要求：${userText}`,
      temperature: 0.3,
      maxTokens: 4096,
    });
    const content = String(j.reply || '');
    let parsed;
    try {
      const m = content.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(m ? m[0] : content);
    } catch (e) {
      parsed = { reply: content || '（模型没有返回内容）', edits: [] };
    }
    return {
      reply: parsed.reply || content || '（空回复）',
      edits: Array.isArray(parsed.edits) ? parsed.edits : [],
      model: j.model || c.model,
    };
  }

  /** 把 edits（支持 insert / replace / delete）合成为完整剧本（校举行号并拒绝重叠区间，从后往前应用） */
  function applyEditsToRgl(rgl, edits, fallbackLine) {
    const lines = String(rgl || '').split('\n');
    const maxLen = Math.max(1, lines.length);
    const fb = Number.isInteger(Number(fallbackLine)) && Number(fallbackLine) >= 1 ? Number(fallbackLine) : 1;
    const toInt = (v, label) => {
      const n = Number(v);
      if (!Number.isFinite(n) || !Number.isInteger(n)) throw new Error(`AI 返回了无效行号（${label}）：${v}`);
      return n;
    };
    const normalized = [];
    for (const e of (edits || [])) {
      if (!e) continue;
      const op = String(e.op || 'insert').toLowerCase();
      if (op !== 'delete' && e.text == null) continue;
      if (op === 'replace') {
        const s = Math.min(Math.max(1, toInt(e.startLine ?? e.line ?? fb, 'replace.startLine')), maxLen);
        const end = Math.min(Math.max(s, toInt(e.endLine ?? s, 'replace.endLine')), maxLen);
        normalized.push({ op, start: s, end, pos: s, text: String(e.text ?? '') });
      } else if (op === 'delete') {
        if (e.startLine == null && e.line == null) throw new Error('AI 返回的 delete 缺少 startLine');
        const s = Math.min(Math.max(1, toInt(e.startLine ?? e.line, 'delete.startLine')), maxLen);
        const end = Math.min(Math.max(s, toInt(e.endLine ?? s, 'delete.endLine')), maxLen);
        normalized.push({ op, start: s, end, pos: s, text: '' });
      } else {
        const at = Math.min(Math.max(0, toInt(e.afterLine ?? fb, 'insert.afterLine')), lines.length);
        normalized.push({ op: 'insert', start: at, end: at, pos: at + 0.5, text: String(e.text ?? '') });
      }
    }
    const ranges = normalized.filter((x) => x.op === 'replace' || x.op === 'delete').sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i].start <= ranges[i - 1].end) {
        throw new Error(`AI 返回的修改区间重叠：第 ${ranges[i - 1].start}-${ranges[i - 1].end} 行与第 ${ranges[i].start}-${ranges[i].end} 行`);
      }
    }
    for (const r of ranges) {
      const hitInsert = normalized.find((x) => x.op === 'insert' && x.start >= r.start && x.start < r.end);
      if (hitInsert) {
        throw new Error(`AI 返回的插入位置（第 ${hitInsert.start} 行后）与修改区间（第 ${r.start}-${r.end} 行）冲突`);
      }
    }
    normalized.sort((a, b) => b.pos - a.pos);
    normalized.forEach((e) => {
      const splitText = (v) => String(v == null ? '' : v).split('\n');
      if (e.op === 'replace') {
        lines.splice(e.start - 1, Math.max(0, e.end - e.start + 1), ...splitText(e.text));
      } else if (e.op === 'delete') {
        if (lines.length && e.start >= 1) lines.splice(e.start - 1, Math.max(1, e.end - e.start + 1));
      } else {
        lines.splice(e.start, 0, ...splitText(e.text));
      }
    });
    return lines.join('\n');
  }

  /** 生成人类可读的 diff 摘要（显示实际改动行，而不是文件前 8 行） */
  function formatEditsDiff(rgl, edits, fallbackLine) {
    const lines = String(rgl || '').split('\n');
    const out = [];
    for (const e of (edits || []).slice(0, 12)) {
      if (!e) continue;
      const op = String(e.op || 'insert').toLowerCase();
      if (op === 'replace') {
        const s = Math.max(1, Number(e.startLine || e.line || fallbackLine || 1));
        const end = Math.max(s, Number(e.endLine || s));
        out.push(`@@ 第 ${s}${end > s ? '–' + end : ''} 行（替换）@@`);
        for (let i = s; i <= Math.min(end, lines.length); i++) out.push('- ' + lines[i - 1]);
        for (const ln of String(e.text || '').split('\n')) out.push('+ ' + ln);
      } else if (op === 'delete') {
        const s = Math.max(1, Number(e.startLine || e.line || 1));
        const end = Math.max(s, Number(e.endLine || s));
        out.push(`@@ 第 ${s}${end > s ? '–' + end : ''} 行（删除）@@`);
        for (let i = s; i <= Math.min(end, lines.length); i++) out.push('- ' + lines[i - 1]);
      } else {
        const at = Math.max(0, Number(e.afterLine ?? fallbackLine ?? 1));
        out.push(`@@ 第 ${at} 行后（插入）@@`);
        for (const ln of String(e.text || '').split('\n')) out.push('+ ' + ln);
      }
    }
    if ((edits || []).length > 12) out.push(`… 另有 ${(edits || []).length - 12} 处改动`);
    return out.join('\n');
  }

  const PRESETS = [
    { id: 'bailian', name: '阿里云百炼（兼容）', baseUrl: 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1', apiFormat: 'chat', model: 'deepseek-v4.1-flash-1214' },
  ];

  async function test() {
    await chat('只回复 ok，不要做任何修改', { rgl: '' }, 1);
    return 'ok';
  }

  window.MWAIRemote = { get, save, enabled, chat, applyEditsToRgl, formatEditsDiff, test, fetchModels, formats: FORMATS, formatLabel, presets: PRESETS };
})();
