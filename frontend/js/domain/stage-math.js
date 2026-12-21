/* Layer: domain
 * Responsibility: Pure stage formulas/math: easing curves, grade/lens CSS filters, sprite blink/mouth timing, deterministic noise and numeric helpers.
 * Depends on: window.MW.Shared (clamp, finiteNumber), MW.Rules (Rust/WASM).
 * Exposes: MW.StageDomain = { seeded, smooth, num, mod, echoEase, mediaTiming, mediaOffset, mediaGain, gradeFilter, lensFilterString, spriteBlinkTick, spriteMouthTick }.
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
  // 背景音乐淡入淡出：按时间轴帧计算当前 BGM 的音量倍率（0..1）。
  // fade 是内核排好的 fx.bgm.fade cue：in 从 0 升到 1，out 从 1 降到 0 并保持静音，
  // inout 先升到 1 再降回 0；只作用于本段 BGM（cue.start 必须落在当前 BGM 起点之后）。
  function bgmFadeFactor(cues, runStart, runEnd, frame) {
    let gain = 1;
    if (!Array.isArray(cues)) return gain;
    const startRun = Math.max(0, num(runStart, 0));
    const endRun = Number.isFinite(Number(runEnd)) ? Number(runEnd) : Infinity;
    const f = num(frame, 0);
    for (const c of cues) {
      if (!c || c.muted || c.kind !== 'fx' || c.id !== 'fx.bgm.fade') continue;
      const s = Math.max(0, num(c.start, 0));
      const len = Math.max(1, num(c.frames, 0));
      const e = s + len;
      if (s < startRun || s >= endRun || e <= startRun || s >= endRun) continue;
      if (f < s) continue;
      const mode = String(c.params?.mode || 'out').toLowerCase();
      let k;
      if (f >= e) k = mode === 'in' ? 1 : 0;
      else {
        const p = clamp((f - s) / (e - s || 1), 0, 1);
        k = mode === 'in' ? p : mode === 'inout' ? 1 - Math.abs(2 * p - 1) : 1 - p;
      }
      gain *= k;
    }
    return clamp(gain, 0, 1);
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
    mediaTiming, mediaOffset, mediaGain, bgmFadeFactor,
    gradeFilter,
    lensFilterString,
    spriteBlinkTick,
    spriteMouthTick,
  };
})();
