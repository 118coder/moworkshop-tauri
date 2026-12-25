/* Layer: feature (perf)
 * Responsibility: 演出台中栏预览：锚点/画面来源工具栏、舞台镜像画布、播放/循环/叠加控制与试用条 HTML；
 *                 只渲染 viewEl 并绑定画布/滑块本地事件，不持有业务状态。
 * Depends on: 注入的 S、P、viewEl getter、active getter、loop 范围 getter、esc/svgIn/fmtTime/paint/lineLabel/NO_TRIAL；window.MW 的 pause/play/seekFrame/getLine/$。
 * Exposes: MW.Features.Perf.createPreviewView(ctx) -> { trialItemsHTML, renderView, updatePlayBtn, stop }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  function createPreviewView(ctx = {}) {
    const S = ctx.S;
    const P = ctx.P;
    const esc = ctx.esc;
    const svgIn = ctx.svgIn;
    const fmtTime = ctx.fmtTime;
    const paint = ctx.paint;
    const lineLabel = ctx.lineLabel;
    const NO_TRIAL = ctx.NO_TRIAL;
    const getEl = typeof ctx.getEl === 'function' ? ctx.getEl : () => null;
    const isActive = typeof ctx.isActive === 'function' ? ctx.isActive : () => false;
    const getRange = typeof ctx.getRange === 'function' ? ctx.getRange : () => ({ a: 0, b: 0 });
    let mirrorRAF = 0;

    function trialItemsHTML() {
      return P.trial.map((t, i) => t.restore
        ? `<span class="pf-chip-main pf-trial is-restore" title="结尾还原 · 第 ${t.line} 行 · ${esc(MW.CommandZh.show(t.text))}">${esc(t.name || '↺ 结尾还原')}</span>`
        : `<button class="pf-chip-main pf-trial${i === P.sel && !P.edit ? ' active' : ''}${t.id ? '' : ' plain'}" data-pf-sel="${i}" title="第 ${t.line} 行 · ${esc(MW.CommandZh.show(t.text))}">${esc(t.name || '指令')}</button>`).join('')
        + `<span class="pf-hint">在第 ${P.anchor || '—'} 行旁边${P.trial.filter((t) => !t.restore).length > 1 ? ' · 点名字改哪一条' : ''}</span>`;
    }
    function renderView() {
      const viewEl = getEl();
      if (!viewEl) return;
      const a = MW.getLine(P.anchor);
      viewEl.innerHTML = `<div class="pf-head pf-view-head">
        <button class="btn small ghost" data-pf-act="compose" title="返回演出台（容器首页与 AE 合成）">← 返回演出台</button>
        <span class="pf-anchor">${svgIn('pin')}<span>单句快加 · 锚点</span><b>第 ${P.anchor || '—'} 行</b><span class="pf-anchor-text">${a ? esc(lineLabel(a)) : '剧本里还没有台词'}</span></span>
        <button class="icon-btn" data-pf-act="anchor-prev" data-tip="上一句 [" aria-label="锚点移到上一句"><svg><use href="#i-chevron-left"/></svg></button>
        <button class="icon-btn" data-pf-act="anchor-next" data-tip="下一句 ]" aria-label="锚点移到下一句"><svg><use href="#i-chevron-right"/></svg></button>
        <span class="sp"></span>
        <div class="seg seg-mini pf-seg" role="group" aria-label="画面来源"><button data-pf-demo="0" class="${P.demo ? '' : 'active'}" aria-pressed="${!P.demo}">我的画面</button><button data-pf-demo="1" class="${P.demo ? 'active' : ''}" aria-pressed="${P.demo}">示例画面</button></div>
      </div>
      <div class="pf-stage"><canvas id="pfMirror" width="1280" height="720" aria-label="舞台预览，点击可播放或暂停"></canvas></div>
      <div class="pf-trialbar pf-main">${P.trial.length ? trialItemsHTML() : NO_TRIAL}</div>
      <div class="pf-transport">
        <button class="play-btn" id="pfPlay" aria-label="播放或暂停"></button>
        <button class="icon-btn" data-pf-act="replay" data-tip="从头再播 R" aria-label="从头再播"><svg><use href="#i-refresh"/></svg></button>
        <button class="icon-btn" id="pfLoop" data-tip="循环播放这一段" aria-label="循环播放这一段" aria-pressed="${P.loop}"><svg><use href="#i-loop"/></svg></button>
        <button class="icon-btn" data-pf-act="stack" data-tip="叠加：再选效果时保留现在这条" aria-label="叠加模式" aria-pressed="${P.stack}"><svg><use href="#i-plus"/></svg></button>
        <input type="range" class="pf-scrub" id="pfScrub" min="0" max="1000" value="0" aria-label="拖动查看画面">
        <span class="pf-time" id="pfTime">${fmtTime(S.time, (S.tl && S.tl.fps) || 30)}</span>
      </div>`;
      const scrub = MW.$('#pfScrub', viewEl);
      scrub.addEventListener('input', () => {
        const { a: loopA, b: loopB } = getRange();
        if (loopB > loopA) { MW.pause(); MW.seekFrame(loopA + (loopB - loopA) * scrub.value / 1000, { select: false }); }
        paint(scrub);
      });
      MW.$('#pfMirror', viewEl).addEventListener('click', () => { if (S.playing) MW.pause(); else MW.play(); });
      MW.$('#pfPlay', viewEl).onclick = () => {
        if (S.playing) MW.pause();
        else {
          const { a: loopA, b: loopB } = getRange();
          if (P.loop && loopB > loopA && (S.time < loopA || S.time >= loopB - 1)) MW.seekFrame(loopA, { select: false });
          MW.play();
        }
      };
      paint(scrub);
      updatePlayBtn();
      startMirror();
    }
    function updatePlayBtn() {
      const viewEl = getEl();
      if (!viewEl) return;
      const b = MW.$('#pfPlay', viewEl);
      if (b) b.innerHTML = svgIn(S.playing ? 'pause' : 'play');
      ['#pfLoop', '[data-pf-act="stack"]'].forEach((sel) => { const x = MW.$(sel, viewEl); if (x) {
        const pressed = sel === '#pfLoop' ? P.loop : P.stack;
        x.classList.toggle('active', pressed); x.setAttribute('aria-pressed', String(pressed));
      } });
    }
    function startMirror() {
      const paintFrame = () => {
        const src = MW.$('#stageCanvas'), dst = MW.$('#pfMirror');
        if (src && dst) { try { dst.getContext('2d').drawImage(src, 0, 0, dst.width, dst.height); } catch (e) {} }
      };
      paintFrame();
      if (mirrorRAF) return;
      const tick = () => {
        const viewEl = getEl();
        if (!isActive() || !viewEl || !document.body.contains(viewEl)) { mirrorRAF = 0; return; }
        paintFrame();
        mirrorRAF = requestAnimationFrame(tick);
      };
      mirrorRAF = requestAnimationFrame(tick);
    }
    function stop() {
      if (mirrorRAF) { cancelAnimationFrame(mirrorRAF); mirrorRAF = 0; }
    }

    return { trialItemsHTML, renderView, updatePlayBtn, stop };
  }

  MW.Features.Perf.createPreviewView = createPreviewView;
})();
