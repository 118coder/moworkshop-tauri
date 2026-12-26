/* Layer: feature (composer)
 * Responsibility: 演出台 AE/PR 式启动台（继续编辑横条 + 三张主入口卡 + 快捷起手芯片）与超轻「新建演出项目」预设弹窗。
 * Depends on: window.MW（MW.Dialogs / MW.S）；HTML 构造由调用方传入 esc / icon / btn / stats。
 * Exposes: MW.Features.Composer.StageHub = { renderHub, openNewCompModal }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  function renderHub(host, ctx = {}) {
    if (!host) return;
    const esc = ctx.esc || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const icon = ctx.icon || (() => '');
    const doc = ctx.doc || null;
    const resume = ctx.resume || null;
    const stats = ctx.stats || { containers: 0, onStage: 0, mine: 0, sys: 0, builtin: 0, used: 0 };
    const totalTemplates = (stats.mine || 0) + (stats.sys || 0) + (stats.builtin || 0);

    const resumeHTML = doc && resume ? `
      <section class="cm-hub-resume" aria-label="继续上次编辑的演出">
        <span class="cm-hub-resume-ico">${icon('film')}</span>
        <div class="cm-hub-resume-meta">
          <div class="cm-hub-resume-title">
            <b>继续编辑「${esc(resume.name || doc.name || '未命名演出')}」</b>
            <span class="cm-hub-badge${resume.dirty ? ' is-dirty' : ''}">${esc(resume.stateLabel || '草稿')}</span>
          </div>
          <small>${esc(resume.summary || '')}</small>
        </div>
        <div class="cm-hub-resume-actions">
          <button type="button" class="cm-hub-btn-primary" data-cm="page:edit">${icon('play')}继续编辑</button>
          <button type="button" class="cm-hub-btn-ghost" data-cm="newCompPreset">${icon('plus')}另建新演出</button>
        </div>
      </section>` : '';

    host.innerHTML = `<div class="cm-hub">
      <header class="cm-hub-hero">
        <h2>${icon('sparkle')}演出台</h2>
        <p>先选择起点：新建演出直接进时间轴；或先管理容器素材、浏览全部模板。</p>
      </header>
      ${resumeHTML}
      <div class="cm-hub-grid" role="list">
        <article class="cm-hub-card is-primary" role="listitem">
          <button type="button" class="cm-hub-card-main" data-cm="newCompPreset">
            <span class="cm-hub-card-ico">${icon('plus')}</span>
            <b>新建演出项目</b>
            <small>设置名称与时长（默认跟随本工程画幅），创建后直接进入时间轴编排。</small>
          </button>
          <div class="cm-hub-quick" role="group" aria-label="一秒快捷创建">
            <span>快捷起手</span>
            <button type="button" data-cm="hubQuick:blank">空白 5s</button>
            <button type="button" data-cm="hubQuick:duet">双人立绘互动</button>
            <button type="button" data-cm="hubQuick:impact">全屏震屏 / 闪烁</button>
          </div>
        </article>
        <article class="cm-hub-card" role="listitem">
          <button type="button" class="cm-hub-card-main" data-cm="page:rack">
            <span class="cm-hub-card-ico">${icon('boxes')}</span>
            <b>编辑容器</b>
            <small>专门新增、定义、预览和整理容器素材（角色 / 常驻立绘 / 场景 / 视频 / 文字）。</small>
            <em class="cm-hub-stat">${stats.containers} 个容器 · ${stats.onStage} 个已上场</em>
          </button>
        </article>
        <article class="cm-hub-card" role="listitem">
          <button type="button" class="cm-hub-card-main" data-cm="page:templates">
            <span class="cm-hub-card-ico">${icon('layers')}</span>
            <b>模板总览</b>
            <small>汇总全部我的模板、系统规则模板、内置示例与当前剧本已用演出。</small>
            <em class="cm-hub-stat">共 ${totalTemplates} 个模板（我的 ${stats.mine} · 规则 ${stats.sys} · 内置 ${stats.builtin}）</em>
          </button>
        </article>
      </div>
    </div>`;
  }

  function openNewCompModal(ctx = {}) {
    const D = MW.Dialogs;
    if (!D || !D.open) return;
    const esc = ctx.esc || ((s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const w = Number(MW.S.doc?.config?.width || MW.S.tl?.width || 1920) || 1920;
    const h = Number(MW.S.doc?.config?.height || MW.S.tl?.height || 1080) || 1080;
    const fps = Number(ctx.fps || MW.S.tl?.fps || 30) || 30;
    const defName = ctx.defaultName || '未命名演出';
    D.open({
      title: '新建演出项目',
      sub: '画幅与帧率自动跟随当前工程，创建后直接进入时间轴。',
      body: `<div class="cm-newcomp-form">
        <label class="cm-newcomp-row"><span>演出名称</span><input class="input" id="hubCompName" type="text" maxlength="72" value="${esc(defName)}" placeholder="例如：开场震屏、双人对峙"></label>
        <label class="cm-newcomp-row"><span>时长（秒）</span>
          <div class="cm-newcomp-dur">
            <input class="input" id="hubCompDur" type="number" min="0.5" max="600" step="0.5" value="5">
            <button type="button" class="btn small ghost" data-dur="3">3s</button>
            <button type="button" class="btn small ghost" data-dur="5">5s</button>
            <button type="button" class="btn small ghost" data-dur="10">10s</button>
          </div>
        </label>
        <div class="cm-newcomp-meta">画幅与帧率：跟随本工程（<b>${w} × ${h} · ${fps} fps</b>）</div>
      </div>`,
      footer: '<button type="button" class="btn ghost" data-close="1">取消</button><button type="button" class="btn primary" id="hubCompCreate">创建并进入时间轴</button>',
      mount(box) {
        const nameEl = box.querySelector('#hubCompName');
        const durEl = box.querySelector('#hubCompDur');
        const okBtn = box.querySelector('#hubCompCreate');
        const submit = () => {
          const name = String(nameEl?.value || '').trim().replace(/[|\r\n]/g, '·') || '未命名演出';
          const sec = Math.max(0.5, Math.min(600, Number(durEl?.value) || 5));
          D.close();
          if (typeof ctx.onCreate === 'function') ctx.onCreate({ name, seconds: sec });
        };
        box.querySelectorAll('[data-dur]').forEach((b) => {
          b.onclick = () => { if (durEl) durEl.value = b.dataset.dur; };
        });
        okBtn.onclick = submit;
        nameEl?.addEventListener('keydown', (e) => { if (!e.isComposing && e.key === 'Enter') { e.preventDefault(); submit(); } });
        durEl?.addEventListener('keydown', (e) => { if (!e.isComposing && e.key === 'Enter') { e.preventDefault(); submit(); } });
        setTimeout(() => { nameEl?.focus(); nameEl?.select(); }, 20);
      },
    });
  }

  MW.Features.Composer.StageHub = Object.freeze({ renderHub, openNewCompModal });
})();
