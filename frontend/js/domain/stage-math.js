/* Layer: domain
 * Responsibility: Pure stage formulas/math: easing curves, grade/lens CSS filters, sprite blink/mouth timing, deterministic noise and numeric helpers.
 * Depends on: window.MW.Shared (clamp, finiteNumber), MW.Rules (Rust/WASM).
 * Exposes: MW.StageDomain = { seeded, smooth, num, mod, echoEase, mediaTiming, mediaOffset, mediaGain, bgmFadeCues, bgmEase, bgmEnvelopeAt, bgmFadeFactor, bgmRunsFromTimeline, bgmPlan, bgmTrackGain, gradeFilter, lensFilterString, spriteBlinkTick, spriteMouthTick }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const clamp = (MW.Shared && MW.Shared.clamp) || ((v, a, b) => Math.min(b, Math.max(a, v)));
  const finiteNumber = (MW.Shared && MW.Shared.finiteNumber) || ((v, d = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  });

  function seeded(i, s = 1) { const x = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); }
  const smooth = (p, a, b) => { const x = clamp((p - a) / (b - a || 1), 0, 1); return x * x * (3 - 2 * x); };
  const num = (v, d) => finiteNumber(v, d);
  const mod = (a, m) => ((a % m) + m) % m;

  const echoEase = (name, t) => MW.Rules.echoEase(name, t);

  // 输入来自同一条内核 cue。in 以秒计，淡入/出以帧计；实时端可复用槽位，修改参数立即生效。
  function mediaTiming(params, out={}) {
    out.rate=clamp(num(params.rate,1),.25,4);
    out.from=Math.max(0,num(params.in,0));
    const loopMode=params.loop==='2'||params.loop==='pingpong'?'pingpong':params.loop==='1'||params.loop==='loop'?'loop':'none';
    out.loopMode=loopMode;
    out.loop=loopMode!=='none';
    out.volume=clamp(num(params.volume,80)/100,0,1);
    out.muted=params.mute==='1'||params.mute==='true';
    if(out.muted)out.volume=0;
    out.fadeIn=Math.max(0,num(params.fadeIn,0));
    out.fadeOut=Math.max(0,num(params.fadeOut,0));
    return out;
  }
  // elapsed 是已经乘过速率的源秒数。loop 可传 true/'1'（从头循环）、'2'/'pingpong'（倒退循环），
  // 或 mediaTiming 给出的 loopMode；到达 duration 代表音频耗尽。
  function mediaOffset(from,elapsed,duration,loop) {
    if (duration<=from) return duration;
    const age=Math.max(0,elapsed), span=duration-from;
    const ping=loop===2||loop==='2'||loop==='pingpong'||loop==='ping';
    if (ping) {
      const cycle=age%(span*2);
      return from+(cycle<=span?cycle:span*2-cycle);
    }
    const repeat=loop===true||loop===1||loop==='1'||loop==='loop';
    return repeat ? from+age%span : Math.min(duration,from+age);
  }
  // 四个时间量必须同单位。预览传帧，离线混音传样本下标，均以原片段开始为零。
  function mediaGain(volume,age,length,fadeIn,fadeOut) {
    return volume*clamp(Math.min(fadeIn>0?age/fadeIn:1,fadeOut>0 && Number.isFinite(length)?(length-age)/fadeOut:1),0,1);
  }
  /* ---- 背景音乐淡入淡出（全局包络 + 音乐切换自然交叉淡化） ----
   * fx.bgm.fade 是全局设置：所有 BGM 共用同一条时间轴淡入淡出包络，不再限定“只作用于当前 BGM 段”。
   * 曲线统一用余弦缓动（两端斜率为 0），避免线性硬切/爆音；同一指令在淡入淡出之间保持连续电平，
   * 不会在指令起点突然从正常音量跳到 0。
   * 音乐切换（音乐1→音乐2 / 停止）时：只要时间轴里存在淡入淡出指令，旧曲按淡出包络收尾、
   * 新曲按淡入包络起来；指令窗口贴着/跨过切换点时直接交叉淡化（旧曲延长尾巴、新曲提前淡入），
   * 保证不是硬切。 */
  const BGM_FADE_ID = 'fx.bgm.fade';
  const bgmEase = (p) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(p, 0, 1));

  function bgmFadeCues(cues) {
    const out = [];
    if (!Array.isArray(cues)) return out;
    for (const c of cues) {
      if (!c || c.muted || c.kind !== 'fx' || c.id !== BGM_FADE_ID) continue;
      const start = Math.max(0, num(c.start, 0));
      const frames = Math.max(1, num(c.frames, 1));
      const raw = String(c.params?.mode || 'in').toLowerCase();
      const mode = raw === 'out' ? 'out' : raw === 'inout' ? 'inout' : 'in';
      out.push({ id: BGM_FADE_ID, kind: 'fx', start, end: start + frames, frames, mode, params: c.params || {} });
    }
    out.sort((a, b) => a.start - b.start || b.end - a.end);
    return out;
  }

  /** 在一条无限长的音轨上按顺序叠加全局 fade 指令，返回连续的音量倍率（0..1）。 */
  function bgmEnvelopeAt(cues, frame) {
    // 开头就是淡入/淡入淡出时从静音起步；否则从正常音量开始。中途的淡入从当前电平平滑升到正常，
    // 不会从满音量突然掉到 0（避免爆音/硬切）。
    const first = cues && cues.length ? cues[0] : null;
    let lvl = first && first.start <= 0 && (first.mode === 'in' || first.mode === 'inout') ? 0 : 1;
    for (const c of cues || []) {
      if (frame < c.start) break;
      const s = c.start, e = c.end, dur = Math.max(1e-6, e - s);
      if (c.mode === 'out') {
        if (frame >= e) lvl = 0;
        else lvl *= 1 - bgmEase((frame - s) / dur);
      } else if (c.mode === 'in') {
        if (frame >= e) lvl = 1;
        else lvl += (1 - lvl) * bgmEase((frame - s) / dur);
      } else {
        const mid = s + dur / 2;
        if (frame >= e) lvl = 0;
        else if (frame < mid) lvl += (1 - lvl) * bgmEase((frame - s) / Math.max(1e-6, mid - s));
        else lvl = 1 - bgmEase((frame - mid) / Math.max(1e-6, e - mid));
      }
    }
    return clamp(lvl, 0, 1);
  }

  /** 兼容入口：全局 BGM 淡入淡出包络（支持旧 4 参数调用，旧 runStart/runEnd 不再限制作用域）。 */
  function bgmFadeFactor(cues, frame, _runEnd, _frame) {
    const f = arguments.length >= 4 ? num(_frame, 0) : num(frame, 0);
    return bgmEnvelopeAt(bgmFadeCues(cues), f);
  }

  /** 从内核 timeline 提取 BGM 段（同名连续重设合并；stop 结束当前段；含行内音乐覆盖）。 */
  function bgmRunsFromTimeline(tl) {
    // 优先按真正占时间的画面段还原：scene.music 同时包含 <BGM> 排队切换和行内音乐覆盖，
    // 与旧离线混音口径一致。零帧指令段跳过，其状态由紧随其后的画面段继承。
    const segRuns = [];
    let cur = null;
    for (const seg of (tl && Array.isArray(tl.segments) ? tl.segments : [])) {
      if (!seg || !(seg.frames > 0)) continue;
      const raw = seg.scene && seg.scene.music ? String(seg.scene.music).trim().replace(/^(['"])(.*)\1$/, '$2').trim() : '';
      const stopped = !raw || /^(?:NA|none|stop|\*)$/i.test(raw);
      if (stopped) { if (cur) { cur.end = Math.max(0, num(seg.start, 0)); cur = null; } continue; }
      if (cur && cur.name === raw) continue;
      if (cur) { cur.end = Math.max(0, num(seg.start, 0)); cur = null; }
      cur = { name: raw, start: Math.max(0, num(seg.start, 0)), end: Infinity };
      segRuns.push(cur);
    }
    if (segRuns.length) return segRuns;
    // 兜底：旧编译产物或没有画面段时，从 bgm AudioEvent 还原生效帧。
    const runs = [];
    const events = (tl && Array.isArray(tl.audio) ? tl.audio : [])
      .filter((ev) => ev && ev.kind === 'bgm' && Number.isFinite(Number(ev.frame)));
    if (events.length) {
      events.sort((a, b) => Number(a.frame) - Number(b.frame));
      cur = null;
      for (const ev of events) {
        const frame = Math.max(0, num(ev.frame, 0));
        const raw = String(ev.name ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
        const stopped = !raw || /^(?:NA|none|stop|\*)$/i.test(raw);
        if (cur && (stopped || cur.name !== raw)) { cur.end = frame; cur = null; }
        if (stopped) continue;
        if (!cur) { cur = { name: raw, start: frame, end: Infinity }; runs.push(cur); }
      }
    }
    return runs;
  }

  /**
   * 给每段 BGM 算好可听区间、淡入/淡出窗口和需要叠加的全局指令。
   * 没有 fade 指令时保持原有直切行为；只要存在任意 fade 指令，全局启用平滑过渡：
   * - 与切换点相邻/相交的指令窗口作为交叉淡化窗口；
   * - 其它切换用最近指令的时长做全局默认淡化。
   */
  function bgmPlan(cues, runs) {
    const fc = bgmFadeCues(cues);
    const list = (Array.isArray(runs) ? runs : [])
      .filter((r) => r && r.name && Number.isFinite(Number(r.start)))
      .map((r) => {
        const start = Math.max(0, num(r.start, 0));
        const e = Number(r.end);
        return { name: String(r.name), start, end: Number.isFinite(e) ? Math.max(start, num(e, start)) : Infinity };
      })
      .sort((a, b) => a.start - b.start);
    const tracks = list.map((r) => ({
      name: r.name, start: r.start, end: r.end,
      audioStart: r.start, audioEnd: r.end,
      fadeIn: null, fadeOut: null, assigned: new Set(), internal: [],
    }));
    const nearestDur = (F) => {
      if (!fc.length) return 0;
      let best = fc[0], bestDist = Infinity;
      for (const c of fc) {
        const d = F < c.start ? c.start - F : F > c.end ? F - c.end : 0;
        if (d < bestDist) { bestDist = d; best = c; }
      }
      return Math.max(1, Math.round(best.frames || 30));
    };
    const touchingAt = (F) => fc.filter((c) => c.start <= F && F <= c.end);
    const applyIncoming = (t, F, allowEarly) => {
      if (!fc.length) return;
      const touching = touchingAt(F);
      const startCue = touching.filter((c) => c.start === F).sort((a, b) => a.end - b.end)[0];
      const endCue = touching.filter((c) => c.end === F).sort((a, b) => b.start - a.start)[0];
      const spanCue = touching.filter((c) => c.start < F && F < c.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
      let win = null, cue = null;
      if (startCue && (startCue.mode === 'in' || startCue.mode === 'inout')) { win = [startCue.start, startCue.end]; cue = startCue; }
      else if (spanCue) { win = [spanCue.start, spanCue.end]; cue = spanCue; }
      else if (endCue && allowEarly) { win = [endCue.start, endCue.end]; cue = endCue; }
      else if (touching.length) { const c = touching[0]; win = [c.start, c.end]; cue = c; }
      if (cue) {
        let s = Math.max(0, win[0]);
        if (!allowEarly) s = Math.max(s, F);
        const e = Math.max(s + 1, win[1]);
        t.fadeIn = { start: s, end: e, source: cue.mode };
        t.audioStart = Math.min(t.audioStart, s);
        t.assigned.add(cue);
        return;
      }
      const D = nearestDur(F);
      if (D > 0) {
        t.fadeIn = { start: F, end: F + D, source: 'auto' };
        t.audioStart = Math.min(t.audioStart, F);
      }
    };
    const applyOutgoing = (t, F, hasNext) => {
      if (!fc.length) return;
      const touching = touchingAt(F);
      const endCue = touching.filter((c) => c.end === F && (c.mode === 'out' || c.mode === 'inout')).sort((a, b) => b.start - a.start)[0]
        || touching.filter((c) => c.end === F).sort((a, b) => b.start - a.start)[0];
      const startCue = touching.filter((c) => c.start === F).sort((a, b) => a.end - b.end)[0];
      const spanCue = touching.filter((c) => c.start < F && F < c.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
      let win = null, cue = null;
      if (endCue) { win = [endCue.start, endCue.end]; cue = endCue; }
      else if (spanCue) { win = [spanCue.start, spanCue.end]; cue = spanCue; }
      else if (startCue) { win = [startCue.start, startCue.end]; cue = startCue; }
      else if (touching.length) { const c = touching[0]; win = [c.start, c.end]; cue = c; }
      if (cue) {
        const s = Math.max(0, win[0]);
        const e = Math.max(s + 1, win[1]);
        t.fadeOut = { start: s, end: e, source: cue.mode };
        t.audioEnd = Math.max(Number.isFinite(t.audioEnd) ? t.audioEnd : F, e);
        t.assigned.add(cue);
        return;
      }
      const D = nearestDur(F);
      if (D > 0) {
        t.fadeOut = { start: F, end: F + D, source: 'auto' };
        t.audioEnd = Math.max(t.audioEnd, F + D);
      }
    };
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const prev = i > 0 ? tracks[i - 1] : null;
      const paired = !!(prev && Number.isFinite(prev.end) && prev.end === t.start);
      if (!paired) applyIncoming(t, t.start, false);
      if (Number.isFinite(t.end)) {
        const next = tracks[i + 1];
        const linked = !!(next && next.start === t.end);
        applyOutgoing(t, t.end, linked);
        if (linked) applyIncoming(next, t.end, true);
      }
    }
    for (const t of tracks) {
      const end = Number.isFinite(t.audioEnd) ? t.audioEnd : Infinity;
      t.internal = fc.filter((c) => !t.assigned.has(c) && c.end > t.audioStart && c.start < end);
    }
    return { cues: fc, tracks };
  }

  /** 某段 BGM 在指定时间轴帧的最终音量倍率（淡入/淡出窗口 × 全局指令包络）。 */
  function bgmTrackGain(track, frame) {
    if (!track) return 0;
    const f = num(frame, 0);
    const a = num(track.audioStart, 0);
    if (f < a - 1e-6) return 0;
    if (Number.isFinite(track.audioEnd) && f >= track.audioEnd - 1e-6) return 0;
    let g = 1;
    const fi = track.fadeIn, fo = track.fadeOut;
    if (fi) {
      const s = num(fi.start, 0), e = Math.max(s + 1e-6, num(fi.end, s + 1));
      if (f < e) g *= bgmEase((f - s) / (e - s));
    }
    if (fo) {
      const s = num(fo.start, 0), e = Math.max(s + 1e-6, num(fo.end, s + 1));
      if (f > s) g *= 1 - bgmEase((f - s) / (e - s));
      if (f >= e) return 0;
    }
    if (Array.isArray(track.internal) && track.internal.length) g *= bgmEnvelopeAt(track.internal, f);
    return clamp(g, 0, 1);
  }

  function gradeFilter(grade, pal) {
    switch (grade) {
      case 'cold': return 'saturate(.72) contrast(1.08) brightness(.94) hue-rotate(-8deg)';
      case 'warm': return 'saturate(1.1) sepia(.12) brightness(1.02)';
      case 'noir': return 'grayscale(1) contrast(1.16) brightness(.92)';
      case 'bleach': return 'saturate(.38) contrast(1.22) brightness(1.07)';
      case 'sepia': return 'sepia(.55) saturate(.8) brightness(.94)';
      case 'night': return 'saturate(.8) brightness(.78) contrast(1.1) hue-rotate(18deg) sepia(.22)';
      case 'sunset': return 'saturate(1.25) sepia(.28) brightness(.98) hue-rotate(-12deg) contrast(1.05)';
      case 'pastel': return 'saturate(.78) brightness(1.1) contrast(.92)';
      case 'vivid': return 'saturate(1.55) contrast(1.12)';
      case 'horror': return 'saturate(.5) contrast(1.28) brightness(.84) hue-rotate(-14deg)';
      default: return 'none';
    }
  }

  function lensFilterString(scene) {
    const lens = scene.lens || {};
    const grade = scene.grade && scene.grade !== 'none' ? scene.grade : ((scene.camera && scene.camera.grade) || 'none');
    const parts = [];
    const g = gradeFilter(grade, null);
    if (g !== 'none') parts.push(g);
    if (num(lens.blur, 0) > .01) parts.push(`blur(${(lens.blur * 10).toFixed(1)}px)`);
    if (num(lens.mono, 0) > .01) parts.push(`grayscale(${clamp(lens.mono, 0, 1).toFixed(2)})`);
    if (num(lens.invert, 0) > .01) parts.push(`invert(${clamp(lens.invert, 0, 1).toFixed(2)})`);
    if (num(lens.pixel, 0) > .01) parts.push(`blur(${(lens.pixel * 2.2).toFixed(1)}px)`);
    return parts.length ? parts.join(' ') : 'none';
  }

  function spriteBlinkTick(eyeLen, meanSec, stdSec, fps, localF, seedKey) {
    if (eyeLen <= 1) return 0;
    const loop = [];
    for (let i = 1; i < eyeLen; i++) loop.push(i);
    for (let i = eyeLen - 2; i >= 1; i--) loop.push(i);
    if (!loop.length) return 0;
    let cur = 0, seg = 0;
    const f = Math.max(0, Math.floor(localF));
    while (cur <= f + loop.length + 1) {
      const u1 = Math.max(1e-6, seeded(seg * 17 + 1, seedKey.length + 11));
      const u2 = seeded(seg * 31 + 7, seedKey.length + 23);
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const gap = Math.max(loop.length, Math.round(meanSec * fps + stdSec * fps * z));
      if (f < cur + gap) {
        const rem = f - (cur + gap - loop.length);
        return rem >= 0 && rem < loop.length ? loop[rem] : 0;
      }
      cur += gap;
      seg++;
    }
    return 0;
  }

  /** 纯口型选择：db 为语音包络数组（由调用方通过 voiceEnvelope 取得）。 */
  function spriteMouthTick(mouthLen, meta, fps, relF, db) {
    if (mouthLen <= 1) return 0;
    // 回声工坊 Sprite.get_tick（core/Sprite.py:54）：audio is None 时口型常驻帧 0。
    // 没有语音就绝不循环张嘴——否则同屏次要角色会「跟着一起说话」。
    if (!meta?.voiceAsset) return 0;
    if (!db || !db.length) return 0;
    const idx = Math.floor(relF) - Math.floor(meta.voiceDelay || 0);
    if (idx < 0 || idx >= db.length) return 0;
    const sorted = [...db].sort((a, b) => a - b);
    const q = (p) => sorted[clamp(Math.floor(p * (sorted.length - 1)), 0, sorted.length - 1)];
    const curDb = db[idx];
    for (let step = 0; step < mouthLen; step++) {
      const frac = mouthLen === 1 ? 0.1 : 0.1 + (0.85 * step) / (mouthLen - 1);
      if (curDb < q(frac)) return step;
    }
    return mouthLen - 1;
  }

  MW.StageDomain = {
    seeded,
    smooth,
    num,
    mod,
    echoEase,
    mediaTiming, mediaOffset, mediaGain,
    bgmFadeCues, bgmEase, bgmEnvelopeAt, bgmFadeFactor, bgmRunsFromTimeline, bgmPlan, bgmTrackGain,
    gradeFilter,
    lensFilterString,
    spriteBlinkTick,
    spriteMouthTick,
  };
})();
