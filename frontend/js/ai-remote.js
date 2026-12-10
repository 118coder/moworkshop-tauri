/* ============================================================
   摸工坊 · 可配置 AI 接口（OpenAI 兼容）
   ------------------------------------------------------------
   - 用户可在「设置 → AI 接口」填入 Base URL / 模型 / API Key
   - 配置存 localStorage（本地桌面应用；不上传任何服务器）
   - 让模型返回 {reply, edits:[{afterLine,text}]}，前端转成剧本补丁
   - 未配置或调用失败时，调用方自动回退到本地 /api/assistant
   ============================================================ */
(function () {
  'use strict';
  const KEY = 'mw.ai';
  const DEFAULTS = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '' };

  function get() {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function save(cfg) {
    const next = Object.assign(get(), cfg || {});
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  }
  function enabled() {
    const c = get();
    return !!(c.apiKey && c.baseUrl && c.model);
  }

  const SYSTEM = `你是「摸工坊」的编剧助理，帮用户修改跑团 Replay 剧本（回声工坊语法）。
可用语法示例：
[角色.差分]:台词
<background>:背景名
<animation>:立绘名
<bubble>:气泡名
<BGM>:音乐名
{音效名}
<weather>:rain=heavy
<camera>:push=1.12
<fx>:vignette=0.45
<wait>:60
#s 章节名
#注释

规则：
1) 只输出一个 JSON 对象，不要额外文字、不要 Markdown 代码块。
2) 结构：{"reply":"给用户看的中文说明","edits":[{"afterLine":行号,"text":"要插入的一行剧本"}]}
3) afterLine 是上下文里给出的行号，表示在该行之后插入；不合适就省略 edits（空数组）。
4) 不要重写整段剧本，只给最小必要改动。`;

  async function chat(userText, doc, line) {
    const c = get();
    if (!c.apiKey) throw new Error('还没有配置 AI 接口（设置 → AI 接口）');
    const all = (doc && doc.rgl ? doc.rgl : '').split('\n');
    const anchor = Math.max(1, Number(line) || 1);
    const from = Math.max(0, anchor - 16);
    const to = Math.min(all.length, anchor + 26);
    const ctx = all.slice(from, to).map((t, i) => `${from + i + 1}: ${t}`).join('\n');

    const body = {
      model: c.model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `当前选中第 ${anchor} 行。\n上下文（行号: 内容）：\n${ctx}\n\n用户要求：${userText}` },
      ],
    };
    const url = String(c.baseUrl).replace(/\/+$/, '') + '/chat/completions';
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.apiKey },
      body: JSON.stringify(body),
    });
    const rawText = await res.text();
    if (!res.ok) throw new Error(`AI 接口返回 ${res.status}：${rawText.slice(0, 220)}`);
    let json;
    try { json = JSON.parse(rawText); } catch (e) { throw new Error('AI 返回不是 JSON：' + rawText.slice(0, 160)); }
    const content = (json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '';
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
      model: c.model,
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
    const c = get();
    const r = await chat('只回复 ok，不要做任何修改', { rgl: '' }, 1);
    return r.reply;
  }

  window.MWAIRemote = { get, save, enabled, chat, applyEditsToRgl, test };
})();
