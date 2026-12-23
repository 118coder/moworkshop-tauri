/* Layer: feature (avg-studio)
 * Responsibility: AVG 中栏只读代码视图（Ren'Py / JSON 预览）的 HTML 生成。
 * Depends on: ctx.esc（HTML 转义）；输入列表由调用方传入。
 * Exposes: MW.Features.AvgStudio.createCodeViews(ctx) -> { renpyHTML, jsonHTML }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createCodeViews(ctx) {
    const { esc } = ctx;

    function renpyHTML(list) {
      const lines = list.map((b) => {
        if (b.kind === 'dialog') return `<span class="rk-key">    </span><span class="rk-str">"${esc(b.speaker)}"</span> <span class="rk-str">"${esc(b.text)}"</span>`;
        if (b.kind === 'narration') return `<span class="rk-key">    narration </span><span class="rk-str">"${esc(b.text)}"</span>`;
        if (b.kind === 'scene') return `<span class="rk-key">    scene </span><span class="rk-var">${esc(b.text || b.raw)}</span>`;
        return `<span class="rk-com">    # ${esc(b.raw)}</span>`;
      });
      return `<div class="avg-code-note">Ren'Py 预览 · 只读，修改请回卡片 / 源码视图</div><pre class="avg-code"><span class="rk-key">label</span> avg_scene_01:\n${lines.join('\n')}\n    <span class="rk-key">return</span></pre>`;
    }

    function jsonHTML(list) {
      const data = list.map((b) => ({ line: b.line, kind: b.kind, title: b.title, text: b.text, start: b.start, frames: b.frames, raw: b.raw }));
      const raw = esc(JSON.stringify(data, null, 2));
      const colored = raw.replace(/&quot;([^&]+?)&quot;(\s*:)/g, '<span class="rk-key">"$1"$2</span>').replace(/&quot;([^&]*?)&quot;/g, '<span class="rk-str">"$1"</span>').replace(/\b(\d+)\b/g, '<span class="rk-num">$1</span>');
      return `<div class="avg-code-note">JSON 预览 · 只读，来自 MW.S.tl.segments 实时映射</div><pre class="avg-code">${colored}</pre>`;
    }

    return { renpyHTML, jsonHTML };
  }

  MW.Features.AvgStudio.createCodeViews = createCodeViews;
})();
