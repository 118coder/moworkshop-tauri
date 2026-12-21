/* Layer: feature (perf)
 * Responsibility: 「结尾还原」：一条演出结束后画面会留下什么、该补哪些复位指令、补在哪（紧跟演出 / 这一句末尾），
 *                 以及按演出前的画面状态把镜头 / 滤镜写回原值。纯逻辑，不碰 DOM 和工程状态。
 * Depends on: 注入的效果目录查询 find(id)；MW.ShowSyntax 的分词工具（可用时）。
 * Exposes: MW.Features.Perf.createRestore({ find }) -> { supports, plan, inlineTime, timeOf }
 *
 * 复位行都按内核的统一语法规则生成：
 *   - timed 效果必须带 time=(开始,结束)；persist / instant 效果不能带时间参数；
 *   - 参数必须是效果目录里有的（例如「聚光蒙层」没有 amount，要用 radius=(0,0) 关掉）。
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  const num = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0';
    return String(Math.round(n * 1000) / 1000);
  };
  const pair = (v) => `(${num(v)},${num(v)})`;
  const nz = (v) => Math.abs(Number(v) || 0) > 1e-6;

  /** 一行演出指令里的 time=(开始,结束)（`<fx:…>:time=` 或 `,time=`）；没有返回 null */
  function inlineTime(text) {
    const m = String(text || '').match(/(?:^|[:,])\s*(?:time|时间)\s*=\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/i);
    if (!m) return null;
    return { start: Math.round(Number(m[1])), end: Math.round(Number(m[2])) };
  }
  /** `<at>:time=(开始,结束)` 前缀行 */
  function atTime(text) {
    const t = String(text || '').trim();
    if (!/^<at>\s*:/i.test(t)) return null;
    return inlineTime(t.replace(/^<at>\s*:/i, ''));
  }
  const idOf = (text) => (String(text || '').match(/^<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_-]+)/) || [])[1] || '';

  function createRestore({ find } = {}) {
    const lookup = (id) => (typeof find === 'function' ? find(id) : null);

    /** 这类效果结束后画面会不会留下东西、留的是什么；自己会退场的返回 null */
    function supports(id) {
      const def = lookup(id);
      if (!def) return null;
      const [tag, kind] = String(id).split('.');
      if (tag === 'camera') {
        if (kind === 'reset' || kind === 'shake' || kind === 'grade') return null;
        return kind === 'handheld' || kind === 'pulse' ? 'persist' : 'end';
      }
      if (tag === 'fx') {
        if (def.timing !== 'persist' || kind === 'clear' || kind === 'stop') return null;
        return 'persist';
      }
      if (tag === 'particle') return kind === 'stop' ? null : 'persist';
      if (tag === 'curtain') return kind === 'close' ? 'end' : null;
      if (tag === 'video') return kind === 'bg' ? 'persist' : null;
      return null;
    }

    /**
     * 给一条演出算复位行。
     * info：/api/perf/parse 的那一项（id / frames）；text：这一行剧本；before：上一行剧本（看有没有 <at> 前缀）；
     * prev：演出前的画面状态 { camera, lens, grade, vignette, dim }（没有就按默认状态算）。
     * 返回 null（不需要还原）或 { when: 'end'|'persist', lines: [剧本行], time: { start, end }|null }。
     */
    function plan(info, text, before, prev) {
      const id = (info && info.id) || idOf(text);
      const when = supports(id);
      if (!when) return null;
      const p = prev || {};
      const out = (lines, time) => ({ when, lines, time: time || null });
      const timed = timeOf(info, text, before);
      if (when === 'end') {
        const r = Math.max(0, timed.end);
        const span = `time=(${r},${r + 1})`;
        if (id === 'curtain.close') {
          // 开幕要占时间才好看：顺序播的幕布接一句顺序的开幕；定了时的就定在合拢那一刻起 24 帧
          return out([timed.fixed ? `<fx:curtain.open>:time=(${r},${r + 24})` : '<fx:curtain.open>:time=(0,24)'], timed);
        }
        return out(cameraLines(p.camera || {}, span, false), timed);
      }
      const [tag, kind] = id.split('.');
      if (tag === 'camera') {
        const cam = p.camera || {};
        const v = kind === 'handheld' ? cam.handheld : cam.pulse;
        const period = kind === 'handheld' ? cam.handheldPeriod : cam.pulsePeriod;
        const line = `<fx:${id}>:strength=${pair(nz(v) ? v : 0)}`;
        return out([nz(period) && nz(v) ? `${line},period=${pair(period)}` : line], null);
      }
      if (tag === 'particle') return out(['<fx:particle.stop>:'], null);
      if (tag === 'video') return out(['<fx:video.stop>:'], null);
      const lens = p.lens || {};
      if (kind === 'bars') return out([`<fx:fx.bars>:size=${pair(lens.bars || 0)}`], null);
      if (kind === 'grade') return out([`<fx:fx.grade>:grade=${gradeOf(p.grade)}`], null);
      if (kind === 'mask') return out([`<fx:fx.mask>:radius=${pair(lens.mask ? lens.maskR || 420 : 0)}`], null);
      if (kind === 'vignette') return out([`<fx:fx.vignette>:amount=${pair(p.vignette || 0)}`], null);
      // 压暗写进画面时乘了 0.9，写回原值要除回去
      if (kind === 'dim') return out([`<fx:fx.dim>:amount=${pair(nz(p.dim) ? p.dim / 0.9 : 0)}`], null);
      const def = lookup(id);
      if (def && def.group === 'mood') {
        // 氛围 = 一整套滤镜：关掉会把模糊 / 泛光 / 暗角这些一并清零，所以先关氛围，再把之前开着的滤镜逐项写回；
        // 氛围还顺手定色调，之前有色调就写回去，没有就回到 none
        const lines = [`<fx:${id}>:amount=${pair(0)}`].concat(lensBack(p));
        if (gradeOf(p.grade) !== 'none') lines.push(`<fx:fx.grade>:grade=${gradeOf(p.grade)}`);
        return out(lines, null);
      }
      return out([`<fx:${id}>:amount=${pair(lens[kind] || 0)}`], null);
    }

    /** 内核里氛围会动到的滤镜（六套氛围的并集）：[场景里的字段, 效果名, 参数名] */
    const LENS_BACK = [
      ['bloom', 'fx.bloom', 'amount'], ['blur', 'fx.blur', 'amount'], ['mono', 'fx.mono', 'amount'],
      ['speed', 'fx.speed', 'amount'], ['film', 'fx.film', 'amount'], ['scan', 'fx.scan', 'amount'],
      ['ca', 'fx.ca', 'amount'], ['bars', 'fx.bars', 'size'],
    ];

    /** 演出前开着的滤镜逐项写回（只写非 0 的；速度线的方向不是默认的也带上） */
    function lensBack(p) {
      const lens = p.lens || {};
      const lines = [];
      for (const [key, fx, param] of LENS_BACK) {
        if (!nz(lens[key])) continue;
        const dir = key === 'speed' && lens.speedDir && lens.speedDir !== 'radial' ? `,dir=${lens.speedDir}` : '';
        lines.push(`<fx:${fx}>:${param}=${pair(lens[key])}${dir}`);
      }
      if (nz(p.vignette)) lines.push(`<fx:fx.vignette>:amount=${pair(p.vignette)}`);
      if (nz(p.dim)) lines.push(`<fx:fx.dim>:amount=${pair(p.dim / 0.9)}`);
      return lines;
    }

    /**
     * 这条演出在时间轴上的位置。内核的规则：定了时的（time=(s,e) 且 s>0，或带 <at> 前缀）从「轮到它时的播放头 + s」算，
     * 不占时间；复位行紧跟在演出后面，轮到它时的播放头和演出一样，所以按演出自己的 frames 往后数就是演出结束那一刻。
     * 没定时的接在前一条后面、长 frames 帧。
     */
    function timeOf(info, text, before) {
      const frames = Math.max(0, Number(info && info.frames) || 0);
      const at = atTime(before);
      if (at && at.end > at.start) return { fixed: true, start: at.start, end: at.end, frames: at.end - at.start };
      const t = inlineTime(text);
      if (t && t.start > 0 && t.end > t.start) return { fixed: true, start: t.start, end: t.end, frames: t.end - t.start };
      return { fixed: false, start: 0, end: frames, frames };
    }

    /** 色调值的写法：空 / none → none */
    function gradeOf(v) {
      const g = String(v || '').trim().toLowerCase();
      return g && g !== 'none' ? g : 'none';
    }

    /**
     * 镜头写回演出前的状态。之前就是默认镜头 → 一行「复位镜头」；
     * 之前已经推近 / 平移 / 倾斜 / 手持 / 呼吸 → 逐项写回原值，复位镜头会把这些一起清掉。
     * span：定在演出结束那一刻的 time=(r,r+1)；不给就不带时间（接在前一条后面顺序执行）。
     * 手持 / 呼吸 / 色调是「一直生效」的效果，内核不让带时间：它们靠排在后面自然落在演出结束时。
     */
    function cameraLines(cam, span) {
      const timed = (id, ...params) => `<fx:${id}>:${(span ? [span] : []).concat(params).join(',')}`;
      const plain = (id, ...params) => `<fx:${id}>:${params.join(',')}`;
      const lines = [];
      if (nz(cam.push) && Math.abs(Number(cam.push) - 1) > 1e-6) lines.push(timed('camera.push', `amount=${pair(cam.push)}`));
      if (nz(cam.panX) || nz(cam.panY)) lines.push(timed('camera.pan', `x=${pair(cam.panX || 0)}`, `y=${pair(cam.panY || 0)}`));
      if (nz(cam.rot)) lines.push(timed('camera.rot', `angle=${pair(cam.rot)}`));
      if (nz(cam.handheld)) lines.push(plain('camera.handheld', `strength=${pair(cam.handheld)}`, ...(nz(cam.handheldPeriod) ? [`period=${pair(cam.handheldPeriod)}`] : [])));
      if (nz(cam.pulse)) lines.push(plain('camera.pulse', `strength=${pair(cam.pulse)}`, ...(nz(cam.pulsePeriod) ? [`period=${pair(cam.pulsePeriod)}`] : [])));
      if (cam.grade && gradeOf(cam.grade) !== 'none') lines.push(plain('fx.grade', `grade=${gradeOf(cam.grade)}`));
      return lines.length ? lines : [timed('camera.reset')];
    }

    return { supports, plan, inlineTime, timeOf, idOf };
  }

  MW.Features.Perf.createRestore = createRestore;
})();
