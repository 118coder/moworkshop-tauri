/* Layer: feature (avg-studio)
 * Responsibility: AVG 模式订阅的 MW 事件（编译/文档/选中/帧推进/舞台重绘/命令语言/剧本切换，以及播放/跟随/模式切换）。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.blockByLine / ctx.visibleBlocks / ctx.buildModel / ctx.renderSoon /
 *             ctx.isTypingInAvg / ctx.appendShortcuts / ctx.updateDebugChrome / ctx.followLine / ctx.updatePreviewTime /
 *             ctx.paintAvgProgress / ctx.paintMirror / ctx.syncAvgFollowBtn / ctx.syncPreviewPlayBtn / ctx.avgFollowReady /
 *             ctx.followPlayback / ctx.paintAvgFollow / ctx.activeSegmentRange / ctx.followEnabled / ctx.clamp /
 *             ctx.getSearchText / ctx.setSearchText / ctx.setRevealBlock / ctx.getPreviewRange / ctx.setPreviewRange。
 * Exposes: MW.Features.AvgStudio.createEvents(ctx) -> { bindHead, bindTail }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createEvents(ctx) {
    const { S, A, blockByLine, visibleBlocks, buildModel, renderSoon, isTypingInAvg, appendShortcuts,
      updateDebugChrome, followLine, updatePreviewTime, paintAvgProgress, paintMirror, syncAvgFollowBtn,
      syncPreviewPlayBtn, avgFollowReady, followPlayback, paintAvgFollow, activeSegmentRange, followEnabled, clamp } = ctx;
    const getSearchText = ctx.getSearchText, setSearchText = ctx.setSearchText;
    const getPreviewRange = ctx.getPreviewRange, setPreviewRange = ctx.setPreviewRange;

    function bindHead() {
      MW.on('compiled', () => { appendShortcuts(); if (S.mode==='avg'&&!isTypingInAvg()) { buildModel(); renderSoon();setTimeout(() => updateDebugChrome(), 0); } });
      MW.on('doc', change => {
        if(S.mode!=='avg'||isTypingInAvg())return;
        buildModel();
        if(change?.history){
          const b=blockByLine(S.selection.line);
          A.selected=change.avgSelection?.slice()??(b?[b.id]:[]);
          A.anchor=A.preview.blockId=b?.id||A.selected[0]||'';ctx.setRevealBlock(false);
          if(!getSearchText())followLine(b);
        }
        renderSoon();
      });
      MW.on('selection', event => {
        if (S.mode !== 'avg' || isTypingInAvg()) return;
        const b = blockByLine(S.selection.line);
        if(b&&!A.selected.includes(b.id)){
          if(getSearchText()&&!visibleBlocks().some(x=>x.id===b.id))setSearchText('');
          if(!getSearchText())followLine(b);
          ctx.setRevealBlock(event?.reveal!==false);
          A.selected=[b.id]; A.anchor=A.preview.blockId=b.id;renderSoon();
        }
      });
      MW.on('tick', () => {
        if (S.mode !== 'avg') return;
        A.preview.frame = S.time; updatePreviewTime();
        paintAvgProgress();
        // 试播只播当前选择的本段：到本段末尾自动停在该段最后一帧。
        const previewRange = getPreviewRange();
        if (S.playing && A.preview.playing && previewRange && !A.debug && !A.perfFullscreen && S.time >= previewRange.to) {
          S.time = clamp(Math.max(previewRange.from, previewRange.to - 1), 0, Math.max(0, (S.tl?.totalFrames || 1) - 1));
          MW.pause();
          MW.Stage?.invalidate?.();
          MW.Stage?.draw?.(S.time);
          updatePreviewTime();
        }
      });
      MW.on('stage-drawn', () => { if (S.mode === 'avg') paintMirror(); });
      MW.on('command-language', () => { if (S.mode==='avg') { buildModel(); renderSoon(); } });
      MW.on('script-selected', (info) => {
        const ep = info && info.episode;
        if (!ep && !(S.mode === 'normal')) return;
        if (S.ui) S.ui.pendingScriptReveal = ep || ((S.source && S.source.episode) || '');
        if (S.mode === 'avg') renderSoon();
      });
    }

    function bindTail() {
      MW.on('playing', () => {
        syncAvgFollowBtn(); syncPreviewPlayBtn(); paintAvgProgress();
        if (S.mode === 'avg' && S.playing && !A.debug && !A.perfFullscreen) {
          if (!A.preview.playing) {
            A.preview.playing = true;
            const range = activeSegmentRange();
            setPreviewRange(range);
            if (range && (S.time < range.from || S.time >= range.to)) {
              S.time = clamp(range.from, 0, Math.max(0, (S.tl?.totalFrames || 1) - 1));
              MW.Stage?.invalidate?.();
            }
          }
          if (avgFollowReady()) {
            const line = MW.FollowPlay?.line() || 0;
            if (line) followPlayback(line);
          } else paintAvgFollow();
        } else {
          A.preview.playing = false; setPreviewRange(null);
          paintAvgFollow();
        }
      });
      MW.on('follow-play', () => {
        syncAvgFollowBtn(); paintAvgProgress();
        if (S.mode !== 'avg') return;
        if (avgFollowReady()) {
          const line = MW.FollowPlay?.line() || 0;
          if (line) followPlayback(line);
        } else paintAvgFollow();
      });
      MW.on('mode', () => {
        renderSoon(); syncAvgFollowBtn(); syncPreviewPlayBtn();
        if (S.mode !== 'avg') { A.preview.playing = false; setPreviewRange(null); return; }
        if (S.playing && !A.debug && !A.perfFullscreen && !A.preview.playing) {
          A.preview.playing = true;
          setPreviewRange(activeSegmentRange());
        }
        if (MW.S.playing && followEnabled() && !A.debug && !A.perfFullscreen && !getSearchText() && (A.view==='card'||A.view==='text')) {
          const line = MW.FollowPlay?.line() || 0;
          if (line) followPlayback(line);
        } else paintAvgFollow();
      });
    }

    return { bindHead, bindTail };
  }

  MW.Features.AvgStudio.createEvents = createEvents;
})();
