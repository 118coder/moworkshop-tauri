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
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) {}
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

  const SYSTEM = `你是「摸工坊」的编剧助理，帮用户修改跑团 Replay 剧本（回声工坊语法）。
可用语法示例：
[角色.差分]:台词
<background>:背景名
<animation>:立绘名
<bubble>:气泡名
<BGM>:音乐名
{音效名}
<fx:weather.rain>:amount=(1,1)
<fx:camera.push>:time=(0,30),amount=(1.12,1.12)
<fx:fx.vignette>:amount=(0.45,0.45)
<wait>:60
#s 章节名
#注释

规则：
1) 只输出一个 JSON 对象，不要额外文字、不要 Markdown 代码块。
2) 结构：{"reply":"给用户看的中文说明","edits":[{"afterLine":行号,"text":"要插入的一行剧本"}]}
3) afterLine 是上下文里给出的行号，表示在该行之后插入；不合适就省略 edits（空数组）。
4) 不要重写整段剧本，只给最小必要改动。`;

  async function apiPost(route, body) {
    const res = await fetch('/api/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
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

  async function chat(userText, doc, line) {
    const c = get();
    if (!c.apiKey) throw new Error('还没有配置 AI 接口（设置 → AI 接口）');
    const all = (doc && doc.rgl ? doc.rgl : '').split('\n');
    const anchor = Math.max(1, Number(line) || 1);
    const from = Math.max(0, anchor - 16);
    const to = Math.min(all.length, anchor + 26);
    const ctx = all.slice(from, to).map((t, i) => `${from + i + 1}: ${t}`).join('\n');

    const j = await apiPost('ai/chat', {
      baseUrl: c.baseUrl,
      apiFormat: c.apiFormat,
      apiKey: c.apiKey,
      model: c.model,
      system: SYSTEM,
      prompt: `当前选中第 ${anchor} 行。\n上下文（行号: 内容）：\n${ctx}\n\n用户要求：${userText}`,
      temperature: 0.3,
      maxTokens: 2048,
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

  /** 把 edits 合成为完整剧本（从后往前插，避免行号漂移） */
  function applyEditsToRgl(rgl, edits, fallbackLine) {
    const lines = String(rgl || '').split('\n');
    const list = (edits || []).filter((e) => e && e.text).slice().sort((a, b) => (Number(b.afterLine) || 0) - (Number(a.afterLine) || 0));
    list.forEach((e) => {
      const at = Math.min(Math.max(0, (Number(e.afterLine) || fallbackLine || 1)), lines.length);
      lines.splice(at, 0, String(e.text));
    });
    return lines.join('\n');
  }

  async function test() {
    await chat('只回复 ok，不要做任何修改', { rgl: '' }, 1);
    return 'ok';
  }

  window.MWAIRemote = { get, save, enabled, chat, applyEditsToRgl, test, fetchModels, formats: FORMATS, formatLabel };
})();
