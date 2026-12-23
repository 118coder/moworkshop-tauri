/* Layer: feature (stage)
 * Responsibility: Preview status badges (time/fps/progress), empty-scene hint class and breadcrumb label.
 * Depends on: injected ctx { MW, clamp, getProofing }.
 * Exposes: MW.Features.Stage.createStageUi(ctx) -> { updateBadges, crumbLabel }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createStageUi(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const getProofing = typeof ctx.getProofing === 'function' ? ctx.getProofing : () => false;
    let sampleStart=0, updates=0, measured=0;
    const setLabel = (el, s) => { if (el && el.textContent !== String(s)) el.textContent = s; };
    function updateBadges(seg, t, repainted = true) {
      if(getProofing())return;
      const fmtTime = MW.fmtTime || window.MW.fmtTime;
      const fallback = (MW.S.source && MW.S.source.episode) || (MW.S.doc && MW.S.doc.meta.name) || '—';
      setLabel(MW.$('#badgeTime'), fmtTime(t, MW.S.tl ? MW.S.tl.fps : 30));
      const prefs=MW.Preferences.current, fps=MW.$('#badgeFps'), bar=MW.$('#replayProgress');
      if(fps){
        const now=performance.now();
        if(!MW.S.playing){sampleStart=updates=measured=0;}
        else if(!sampleStart)sampleStart=now;
        else {
          if (repainted) updates++;
          if (now - sampleStart >= 600) { measured = Math.round(updates*1000/(now-sampleStart)); sampleStart = now; updates = 0; }
        }
        if (fps.parentElement.hidden !== !prefs.showFps) fps.parentElement.hidden = !prefs.showFps;
        setLabel(fps, measured || MW.S.tl?.fps || 30);
        const title = measured ? '舞台实际刷新次数 / 秒' : '工程帧率';
        if (fps.parentElement.title !== title) fps.parentElement.title = title;
      }
      if(bar){
        if (bar.hidden !== (prefs.progress === 'hide')) bar.hidden = prefs.progress === 'hide';
        if (bar.dataset.style !== prefs.progress) bar.dataset.style = prefs.progress;
        bar.style.transform=`scaleX(${clamp(t/Math.max(1,(MW.S.tl?.totalFrames||1)-1),0,1)})`;}

      setLabel(MW.$('#crumbChapter'), (seg && seg.chapter) || fallback);
      setLabel(MW.$('#crumbLabel'), crumbLabel(seg));
      // 黑场提示：只切舞台容器的 class，绝不画进 canvas（会被录进导出）
      const area = MW.$('#stageArea');
      if (area) {
        const sc = seg && seg.scene;
        const empty = !seg || !sc || !(sc.background || sc.sprites?.length || sc.dice || Object.keys(sc.hp||{}).length ||
          sc.bubbles?.length || sc.props?.length || sc.title || seg.dialogue || seg.cues?.length);
        area.classList.toggle('no-scene', !!empty);
      }
    }

    /** 面包屑：台词 → 背景 → 立绘 → 行号；绝不把 <set:设备> 这类技术字段显示给用户 */
    function crumbLabel(seg) {
      if (!seg) return '舞台就绪';
      const raw = String(seg.label || '');
      const technical = /tx_|method|设备/.test(raw) || !/[\u4e00-\u9fa5]/.test(raw);
      const sc = seg.scene || {};
      if (!technical && seg.dialogue && seg.dialogue.text) return raw.replace('｜', ' · ');
      if (sc.background && sc.background.name) return '背景 · ' + sc.background.name;
      const sp = (sc.sprites || [])[0];
      if (sp && sp.name) return '立绘 · ' + sp.name;
      if (seg.line) return `第 ${seg.line} 行`;
      return '舞台就绪';
    }

    return { updateBadges, crumbLabel };
  }

  MW.Features.Stage.createStageUi = createStageUi;
})();
