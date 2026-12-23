/* Layer: features/timeline
 * Responsibility: 片段 DOM 模板（clipHTML/裁剪把手）与轨道片段生成（主线、并行轨、事件、视频、章节、对话、图层、
 *            立绘/气泡/检定、配音、单角色/道具/常驻图片、调整图层、特效、标题）；含图层内容缓存与调整层空态。
 * Depends on: window.MW（MW.S、MW.getLine、MW.getOv、MW.stmtOfLine）；由 timeline.js 注入 getZoom / frameToX /
 *            esc / fmtTime / inWindow / lineLabel / cueLabel / previousLineMatching / replayLabel / soundInfo /
 *            soundSeconds / soundLength / TrackState / spriteLayerKey / bubbleLayerKey。
 * Exposes: MW.Features.Timeline.createClipRender(ctx) -> { trimHandleHTML, clipHTML, layerContent, renderLane, isAdjustEmpty }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createClipRender(ctx) {
    const {
      getZoom, frameToX, esc, fmtTime, inWindow, lineLabel, cueLabel, previousLineMatching,
      replayLabel, soundInfo, soundSeconds, soundLength, TrackState, spriteLayerKey, bubbleLayerKey,
    } = ctx;

    function trimHandleHTML() {
      return '<span class="trim trim-l" data-trim="left"></span><span class="trim trim-r" data-trim="right"></span>';
    }

    function clipHTML(seg, opts = {}) {
      if (!inWindow(seg)) return '';
      const x = frameToX(seg.start);
      const w = Math.max(5, frameToX(Math.max(1, seg.frames)));
      const cls = ['clip', opts.cls || ''].filter(Boolean).join(' ');
      const colorVar = opts.color ? `--speaker-color:${opts.color};` : '';
      const label = opts.label || seg.label;
      const detach = MW.getOv(seg.line).offset ? '<span class="detach-mark"></span>' : '';
      // 缩略图太多会拖慢渲染；句数多的时候只画色块（原来这里引用了外层不存在的 segs，放大到 >80 会 ReferenceError）
      const thumb = opts.thumb && w > 64 && getZoom() > 80 && (((MW.S.tl && MW.S.tl.segments) || []).length < 220);
      return `<div class="${cls}" data-line="${seg.line}" style="left:${x}px;width:${w}px;${colorVar}" title="${esc(label)} · ${esc(fmtTime(seg.start, MW.S.tl.fps))}">
      ${thumb ? `<canvas width="160" height="90"></canvas>` : ''}
      <span class="cl-label">${esc(label)}</span>${detach}
      ${opts.trim !== false ? trimHandleHTML() : ''}
    </div>`;
    }

    // 内核的图层快照是不可变的。文字、角色或坐标一变就会换数组；平移时不重复做 JSON 比较。
    const layerContentCache = new WeakMap();
    function layerContent(scene, key) {
      const isBubble = key.startsWith('Bb'), items = isBubble ? scene?.bubbles : scene?.sprites;
      if (!items?.length) return null;
      let cache = layerContentCache.get(items);
      if (!cache) { cache = new Map(); layerContentCache.set(items, cache); }
      if (cache.has(key)) return cache.get(key);
      const shown = items.filter(x => isBubble
        ? (key === 'Bb' ? !x.persistent : key === 'BbS' ? x.persistent : bubbleLayerKey(x) === key)
        : (x.alpha ?? 100) > 0 && spriteLayerKey(x) === key);
      const label = shown.map(x => isBubble ? x.header || x.media : x.name).filter(Boolean).join('、');
      const value = label ? { label, state: JSON.stringify(shown.map(x => isBubble
        ? [x.media, x.text, x.x, x.y, x.w, x.h] : [x.portrait, x.expression, x.alpha, x.x, x.y, x.scale])) } : null;
      cache.set(key, value);
      return value;
    }

    let adjustEmpty = false;

    function renderLane(lane, segs) {
      const tl = MW.S.tl;
      const byIndex = (i) => tl.segments[i];
      const fps = tl.fps;
      if (lane === 'main') {
        return (tl.stmts || []).filter((s) => s.track === 0 && s.frames > 0 && inWindow(s)).map((s) => {
          const kind = (byIndex(s.slice) || {}).kind || 'dialog';
          const seg = byIndex(s.slice);
          const sp = seg && seg.dialogue && seg.dialogue.speakers[0];
          const cls = kind === 'dialog' ? 'dialog' : kind === 'scene' || kind === 'place' ? 'bg' : 'title';
          return `<div class="clip ${cls}" data-track="0" data-line="${s.line}" style="left:${frameToX(s.start)}px;width:${Math.max(6, frameToX(Math.max(1, s.frames)))}px;${sp && sp.color ? `--speaker-color:${sp.color};` : ''}" title="${esc(lineLabel(s.line, 40))} · ${esc(fmtTime(s.start, fps))}">
          <span class="cl-label">${esc(lineLabel(s.line))}</span>${trimHandleHTML()}</div>`;
        }).join('');
      }
      if (lane.startsWith('trk:')) {
        const t = Number(lane.slice(4));
        const st = TrackState.get(t);
        const cls = `clip fx movable${st.mute ? ' trk-muted' : ''}${st.lock ? ' trk-locked' : ''}`;
        if (st.custom) {
          return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => (c.track || 0) === t && ['image', 'audio', 'video'].includes(c.kind) && inWindow(c)).map(({ c, i }) => {
            const frames = c.frames || (c.end > c.start ? c.end - c.start : 30);
            return `<div class="${cls}" data-line="${c.line}" data-track="${t}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(frames))}px" title="${esc(cueLabel(c))} · 轨道 ${t}${st.mute ? ' · 已停用' : ''}${st.lock ? ' · 已锁定' : ''}">
            <span class="cl-label">${esc(cueLabel(c))}</span>${st.lock ? '' : trimHandleHTML()}</div>`;
          }).join('');
        }
        return (tl.stmts || []).filter((s) => s.track === t && s.frames > 0 && inWindow(s)).map((s) => `<div class="${cls}" data-line="${s.line}" data-track="${s.track}" style="left:${frameToX(s.start)}px;width:${Math.max(8, frameToX(Math.max(1, s.frames || 2)))}px" title="${esc(lineLabel(s.line, 40))} · 轨道 ${s.track}${st.mute ? ' · 已停用' : ''}${st.lock ? ' · 已锁定' : ''}${s.frames ? ' · ' + esc(fmtTime(s.start, fps)) : ''}">
        <span class="cl-label">${esc(lineLabel(s.line))}</span>${st.lock ? '' : trimHandleHTML()}</div>`).join('');
      }
      if (lane === 'event') {
        return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => c.kind !== 'video' && !c.id.startsWith('global.') && inWindow(c)).map(({ c, i }) => {
          const frames = c.frames || (c.end > c.start ? c.end - c.start : 12);
          return `<div class="clip fx${c.muted ? ' trk-muted' : ''}" data-line="${c.line}" data-track="${c.track || 0}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(6, frameToX(frames))}px" title="${esc(cueLabel(c))} · ${esc(fmtTime(c.start, fps))}">
          <span class="cl-label">${esc(cueLabel(c))}</span></div>`;
        }).join('');
      }
      if (lane === 'video') {
        return (tl.cues || []).map((c, i) => ({ c, i })).filter(({ c }) => c.kind === 'video' && !c.id.startsWith('global.') && inWindow(c)).map(({ c, i }) => {
          const frames = c.frames || (c.end > c.start ? c.end - c.start : 30);
          return `<div class="clip music${c.muted ? ' trk-muted' : ''}" data-line="${c.line}" data-track="${c.track || 0}" data-cue="${i}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(frames))}px" title="${esc(cueLabel(c))}">
          <span class="cl-label">${esc(cueLabel(c))}</span>${TrackState.isLocked(c.track) ? '' : trimHandleHTML()}</div>`;
        }).join('');
      }
      if (lane === 'chapter') {
        const chapters = (tl.chapters && tl.chapters.length) ? tl.chapters : [{ title: (MW.S.source && MW.S.source.episode) || '全片', start: 0, end: tl.totalFrames, line: 0 }];
        return chapters.map((c) =>
          `<div class="clip title" data-line="${c.line || 0}" style="left:${frameToX(c.start)}px;width:${Math.max(10, frameToX(c.end - c.start))}px" title="${esc(c.title)}">
          <span class="cl-label">${esc(c.title)}</span></div>`).join('');
      }
      if (lane === 'dialog') {
        return segs.filter((s) => s.kind === 'dialog' && s.frames > 0).map((s) => {
          const speaker = s.dialogue && s.dialogue.speakers[0];
          return clipHTML(s, { cls: 'dialog' + (getZoom() > 54 ? ' thumbnail' : ''), color: speaker ? speaker.color : '', thumb: true });
        }).join('');
      }
      if (lane.startsWith('layer:')) {
        const key = lane.slice(6), runs = [];
        for (const seg of segs) {
          if (!seg.frames) continue;
          const info = layerContent(seg.scene, key);
          if (!info) continue;
          const { label, state } = info, last = runs.at(-1);
          if (last && last.label === label && last.end === seg.start && last.state === state) { last.end = seg.end; last.frames += seg.frames; }
          else runs.push({ line: seg.line, start: seg.start, end: seg.end, frames: seg.frames, label, state });
        }
        return runs.map(r => clipHTML(r, { cls: 'fx', trim: true })).join('');
      }
      if (lane === 'location' || lane === 'cast' || lane === 'replay') {
        const runs = [];
        for (const seg of segs) {
          if (!seg.frames) continue;
          const label = lane === 'replay' ? replayLabel(seg.scene) : lane === 'location' ? seg.scene.bubbles.filter(b => b.persistent).map(b => b.text || b.media).join(' · ') : seg.scene.sprites.filter(s => s.alpha > 0).map(s => s.name).join('、');
          if (!label) continue; const last = runs.at(-1);
          const eventStart = lane === 'replay' ? Math.max(seg.scene.dice?.start ?? -1, ...Object.values(seg.scene.hp || {}).map(h => h.start)) : null;
          const state = lane === 'cast' ? JSON.stringify(seg.scene.sprites.filter(x => x.alpha > 0).map(x => [x.slot, x.name, x.portrait, x.expression, x.alpha, x.x, x.y, x.scale, x.mirror])) : lane === 'location' ? JSON.stringify(seg.scene.bubbles.filter(x => x.persistent).map(x => [x.media, x.text, x.x, x.y, x.image, x.w, x.h])) : '';
          if (last?.label === label && last.end === seg.start && last.eventStart === eventStart && last.state === state) { last.end = seg.end; last.frames += seg.frames; }
          else runs.push({ ...seg, label, eventStart, state });
        }
        return runs.map(r => {
          const target = lane === 'location' ? previousLineMatching(r.line, /^<bubble>(?:<[^>]+>)?\s*:/i) : lane === 'cast' ? previousLineMatching(r.line, /^<animation>(?:<[^>]+>)?\s*:/i) : r.line;
          return clipHTML(r, { cls: lane === 'cast' ? 'fx' : 'title', trim: lane !== 'replay' }).replace(/^<div class="clip/, `<div data-drag-line="${target || r.line}" class="clip`);
        }).join('');
      }
      if (lane === 'voice') {
        const seen = new Set(), clips = [];
        for (const s of segs) {
          const { recorded, pending } = soundInfo(s);
          if ((!recorded && !pending) || seen.has(s.line)) continue;
          seen.add(s.line);
          const who = s.dialogue?.speakers?.[0]?.name || '配音', seconds = recorded?.seconds;
          const frames = seconds ? Math.round(seconds * fps) : MW.stmtOfLine(s.line)?.frames || s.frames;
          const label = who + ' · ' + (recorded?.magic?.beat?.name || recorded?.magic?.fx?.name || (pending ? '待配音' : seconds ? seconds + ' 秒' : '原声'));
          clips.push(clipHTML({ ...s, start: s.stmtStart ?? s.start, frames }, { cls: pending ? 'fx' : 'music', trim: true, label }));
        }
        return clips.join('');
      }
      if (lane.startsWith('sp:')) {
        const name = lane.slice(3);
        let out = '';
        let start = null;
        segs.forEach((s) => {
          const present = (s.scene.sprites || []).some((x) => x.name === name);
          if (present && start == null) start = s;
          if (!present && start) { out += clipHTML(start, { cls: 'fx', trim: false, label: start.name + ' · ' + name }); start = null; }
        });
        if (start) out += clipHTML(start, { cls: 'fx', trim: false, label: name });
        return out;
      }
      if (lane === 'prop') return segs.filter((s) => (s.scene.props || []).length).map((s) => clipHTML(s, { cls: 'title', trim: false, label: s.scene.props.map((p) => p.name).join('、') })).join('');
      if (lane === 'persistent-image') {
        // 内核暂无独立的常驻图片类型，先映射 <fx:prop.show> 道具/图片；没有内容时显示空态。
        return segs.filter((s) => (s.scene.props || []).length).map((s) => {
          const target = previousLineMatching(s.line, /^<fx:prop[.]show/i) || s.line;
          return clipHTML(s, { cls: 'title', trim: true, label: s.scene.props.map((p) => p.name).join('、') }).replace(/^<div class="clip/, `<div data-drag-line="${target}" class="clip`);
        }).join('');
      }
      if (lane === 'clue') return '';
      if (lane === 'adjust') {
        // 调整图层：把 scene.grade / lens / vignette / dim / flash / fx_params 等连续状态合成片段
        const zh = { cold: '冷调', warm: '暖调', noir: '黑白', sepia: '泛黄', bleach: '褪色' };
        const lensZh = { film: '老电影', ca: '色差', bloom: '泛光', blur: '模糊', mono: '单色', invert: '反色', pixel: '像素化', bars: '黑边', speed: '速度线', godray: '光束', bgblur: '背景虚化', scan: '扫描线', mask: '聚光' };
        const lenses = Object.entries(lensZh);
        const sortedParams = (obj) => {
          if (!obj || typeof obj !== 'object') return null;
          const keys = Object.keys(obj).sort();
          if (!keys.length) return null;
          const out = {};
          for (const k of keys) out[k] = obj[k];
          return out;
        };
        const stateOf = (seg) => {
          const sc = seg.scene || {}, lens = sc.lens || {}, weather = sc.weather || {};
          const labels = [];
          const grade = String(sc.grade || 'none');
          if (grade && grade !== 'none') labels.push('调色·' + (zh[grade] || grade));
          if ((sc.vignette || 0) > 0.001) labels.push('暗角');
          if ((sc.dim || 0) > 0.001) labels.push('压暗');
          if ((sc.flash || 0) > 0.001) labels.push('闪白');
          if ((sc.glitch || 0) > 0.001) labels.push('故障');
          if ((sc.shake || 0) > 0.001) labels.push('震屏');
          const lensState = [];
          for (const [k, name] of lenses) {
            const v = Number(lens[k]) || 0;
            if (v > 0.001) { labels.push(name); lensState.push([k, v]); }
          }
          const weatherState = [];
          for (const [k, name] of [['rain', '雨'], ['snow', '雪'], ['fog', '雾'], ['dust', '浮尘']]) {
            const v = Number(weather[k]) || 0;
            if (v > 0.001) { labels.push(name); weatherState.push([k, v]); }
          }
          const fxParams = sortedParams(sc.fxParams);
          const lensParams = sortedParams(sc.lensParams);
          if (!labels.length && (fxParams || lensParams)) labels.push('画面调整');
          if (!labels.length) return null;
          const state = JSON.stringify([grade, +(sc.vignette || 0), +(sc.dim || 0), +(sc.flash || 0), +(sc.glitch || 0), +(sc.shake || 0), lensState, weatherState, fxParams, lensParams]);
          return { key: state, label: labels.join(' · ') };
        };
        const runs = [];
        for (const seg of segs) {
          if (!seg.frames) continue;
          const st = stateOf(seg);
          if (!st) continue;
          const last = runs.at(-1);
          if (last && last.key === st.key && last.end === seg.start) { last.end = seg.end; last.frames += seg.frames; }
          else runs.push({ ...seg, key: st.key, label: st.label });
        }
        adjustEmpty = runs.length === 0;
        return runs.map((r) => clipHTML(r, { cls: 'fx', trim: false })).join('');
      }
      if (lane === 'fx') {
        return segs.filter((s) => s.kind === 'extension' && ['fx', 'camera', 'weather'].includes((s.raw.match(/^<(\w+)>/) || [])[1])).map((s) => clipHTML(s, { cls: 'fx', trim: false })).join('');
      }
      if (lane === 'title') return segs.filter((s) => s.scene.title).map((s) => clipHTML(s, { cls: 'title', trim: false })).join('');
      return '';
    }

    return { trimHandleHTML, clipHTML, layerContent, renderLane, isAdjustEmpty: () => adjustEmpty };
  }

  MW.Features.Timeline.createClipRender = createClipRender;
})();
